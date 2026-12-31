"""Presigned object transfer, archive extraction, and dependency installation."""

import os
import re
import tempfile
import zipfile
from pathlib import Path
from urllib.parse import urlparse

ALLOWED_PIP_ENV_VARS = frozenset({"PATH", "HOME", "LANG", "LC_ALL", "TZ", "TMPDIR", "TEMP", "TMP", "PYTHONPATH"})
PYTORCH_CPU_INDEX_URL = "https://download.pytorch.org/whl/cpu"
PYTORCH_CPU_PIP_OPTIONS = ("--index-url", PYTORCH_CPU_INDEX_URL, "--only-binary=:all:", "--no-deps")
_TORCH_CPU_PIN = re.compile(
    r"^torch(?:\[[^\]]+\])?\s*==\s*([0-9][A-Za-z0-9._-]*\+cpu)\s*(?:;.*)?$",
    re.IGNORECASE,
)


def extract_pytorch_cpu_pins(requirements_path: Path) -> list[str]:
    """Return exact ``torch==<version>+cpu`` pins declared in requirements.txt."""
    if not requirements_path.exists():
        return []
    pins = []
    pending = ""
    for raw_line in requirements_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.rstrip()
        if line.endswith("\\"):
            pending += line[:-1] + " "
            continue
        logical = (pending + line).split("#", 1)[0].strip()
        pending = ""
        if not logical:
            continue
        match = _TORCH_CPU_PIN.match(logical)
        if match:
            pins.append(f"torch=={match.group(1)}")
    if pending:
        logical = pending.split("#", 1)[0].strip()
        match = _TORCH_CPU_PIN.match(logical)
        if match:
            pins.append(f"torch=={match.group(1)}")
    return pins


def get_isolated_pip_env(base_env: dict | None = None) -> dict[str, str]:
    source = os.environ if base_env is None else base_env
    return {k: v for k, v in source.items() if k in ALLOWED_PIP_ENV_VARS}


def validate_safe_requirements(requirements_path: Path) -> None:
    if not requirements_path.exists():
        return
    text = requirements_path.read_text(encoding="utf-8")
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        lower_line = line.lower()
        if any(
            lower_line.startswith(opt)
            for opt in (
                "-e",
                "--editable",
                "--extra-index-url",
                "--index-url",
                "--find-links",
                "--trusted-host",
            )
        ):
            raise RuntimeError(f"Disallowed pip option in requirements.txt: '{line}'")
        if any(scheme in lower_line for scheme in ("git+", "http://", "https://", "ftp://", "file://")):
            raise RuntimeError(f"Remote URL and VCS dependencies are disallowed in requirements.txt: '{line}'")
        if line.startswith((".", "/", "\\")) or ".." in line:
            raise RuntimeError(f"Local path references are disallowed in requirements.txt: '{line}'")
        if any(char in line for char in (";", "&", "|", "`", "$")):
            raise RuntimeError(f"Disallowed shell characters in requirements.txt: '{line}'")


def validate_presigned_url(uri: str) -> None:
    parsed = urlparse(uri)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise RuntimeError("Training runner requires a presigned HTTP(S) URL.")


def download_presigned_url(uri, destination, requests_module, log):
    validate_presigned_url(uri)
    destination.parent.mkdir(parents=True, exist_ok=True)
    log(f"Downloading presigned URL to {destination}")
    with requests_module.get(uri, stream=True, timeout=300) as response:
        response.raise_for_status()
        with open(destination, "wb") as output:
            output.writelines(response.iter_content(chunk_size=8192))


def upload_presigned_url(source, uri, requests_module, log):
    validate_presigned_url(uri)
    log(f"Uploading {source} via presigned PUT URL")
    with open(source, "rb") as handle:
        response = requests_module.put(uri, data=handle, headers={"Content-Type": "application/gzip"}, timeout=300)
    if response.status_code not in (200, 201, 204):
        raise RuntimeError(f"Presigned PUT upload failed with HTTP status {response.status_code}")


def request_output_upload_url(endpoint, capability, requests_module):
    validate_presigned_url(endpoint)
    if not capability:
        raise RuntimeError("Missing output upload capability.")
    response = requests_module.post(
        endpoint,
        headers={"Authorization": f"Bearer {capability}"},
        timeout=30,
    )
    if response.status_code != 200:
        raise RuntimeError(f"Output upload URL request failed with HTTP status {response.status_code}.")
    upload_url = str(response.json().get("upload_url", "")).strip()
    validate_presigned_url(upload_url)
    return upload_url


MAX_EXTRACT_FILES = 20_000
MAX_EXTRACT_BYTES = 4 * 1024**3
# A single huge member that shrinks this much is a decompression bomb, not data.
MAX_COMPRESSION_RATIO = 500
RATIO_CHECK_MIN_BYTES = 100 * 1024**2


def safe_extract_zip(
    zip_path,
    destination,
    *,
    max_files=MAX_EXTRACT_FILES,
    max_uncompressed_bytes=MAX_EXTRACT_BYTES,
    check_compression_ratio=True,
):
    """Extract a zip after checking paths, symlinks, entry count and expanded size.

    The limits use the sizes declared in the central directory; ``zipfile`` stops
    reading each member at its declared size, so a forged header cannot expand
    past what was checked here.
    """
    destination.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(zip_path) as archive:
        members = archive.infolist()
        if len(members) > max_files:
            raise RuntimeError(f"Zip contains too many entries ({len(members)} > {max_files}).")
        if sum(member.file_size for member in members) > max_uncompressed_bytes:
            raise RuntimeError(f"Zip expands beyond the {max_uncompressed_bytes} byte limit.")
        destination_root = destination.resolve()
        for member in members:
            member_path = (destination / member.filename).resolve()
            is_symlink = (member.external_attr >> 16) & 0o170000 == 0o120000
            if not member_path.is_relative_to(destination_root) or is_symlink:
                raise RuntimeError("Source zip contains an unsafe path.")
            if (
                check_compression_ratio
                and member.file_size >= RATIO_CHECK_MIN_BYTES
                and member.file_size > max(member.compress_size, 1) * MAX_COMPRESSION_RATIO
            ):
                raise RuntimeError(f"Zip member {member.filename} looks like a decompression bomb.")
        archive.extractall(destination)


def install_requirements(
    requirements_path,
    *,
    subprocess_module,
    python_executable,
    source_dir,
    detail,
    log,
    env=None,
    progress=None,
):
    if not requirements_path.exists():
        return
    validate_safe_requirements(requirements_path)
    log("Installing requirements.txt")
    clean_env = get_isolated_pip_env(env)
    from .pip_stream import install

    clean_env["TERM"] = "xterm"
    pytorch_cpu_pins = extract_pytorch_cpu_pins(requirements_path)
    if pytorch_cpu_pins:
        log(f"Installing PyTorch CPU wheels from {PYTORCH_CPU_INDEX_URL}")
        with tempfile.TemporaryDirectory() as tmp_dir:
            cpu_requirements_path = Path(tmp_dir) / "pytorch-cpu-requirements.txt"
            cpu_requirements_path.write_text("\n".join(pytorch_cpu_pins) + "\n", encoding="utf-8")
            cpu_code = install(
                [
                    python_executable,
                    "-u",
                    "-m",
                    "pip",
                    "install",
                    "--progress-bar",
                    "on",
                    *PYTORCH_CPU_PIP_OPTIONS,
                    "-r",
                    str(cpu_requirements_path),
                ],
                subprocess_module=subprocess_module,
                cwd=str(source_dir),
                env=clean_env,
                detail=detail,
                progress=progress or (lambda line, **kwargs: detail(line)),
            )
            if cpu_code != 0:
                raise RuntimeError(f"pip install PyTorch CPU requirements failed with exit code {cpu_code}")
    code = install(
        [python_executable, "-u", "-m", "pip", "install", "--progress-bar", "on", "-r", str(requirements_path)],
        subprocess_module=subprocess_module, cwd=str(source_dir), env=clean_env,
        detail=detail, progress=progress or (lambda line, **kwargs: detail(line)),
    )
    if code != 0:
        raise RuntimeError(f"pip install -r requirements.txt failed with exit code {code}")
