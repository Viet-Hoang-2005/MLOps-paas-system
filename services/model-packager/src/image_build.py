"""Docker build-context generation and image publication."""

import os
import re
from pathlib import Path

from packaging.requirements import Requirement
from packaging.version import Version
from src.mlops_input_rules import read_rules

# Packages the serving image pins itself; a model's requirements must not replace them.
PROTECTED_PACKAGES = frozenset(
    {
        "fastapi",
        "uvicorn",
        "starlette",
        "pydantic",
        "pydantic-core",
        "bentoml",
        "httpx",
        "mlflow",
        "mlflow-skinny",
        "mlflow-tracing",
        # Preserve the serving runtime's NumPy/PyArrow ABI-compatible pair.
        "numpy",
        "pyarrow",
    }
)
MLFLOW_FAMILY = frozenset({"mlflow", "mlflow-skinny", "mlflow-tracing"})
MLFLOW_VERSION = "3.18.0"
_REQUIREMENT_NAME = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?")
PYTORCH_CPU_PIP_OPTIONS = (
    "--index-url", "https://download.pytorch.org/whl/cpu", "--only-binary=:all:", "--no-deps",
)


def _logical_lines(requirements_text):
    """Requirement lines with backslash continuations joined, as pip reads them."""
    lines, pending = [], ""
    for raw in requirements_text.splitlines():
        line = raw.rstrip()
        if line.endswith(chr(92)):
            pending += line[:-1] + " "
            continue
        lines.append(pending + line)
        pending = ""
    if pending:
        lines.append(pending)
    return lines


def requirement_name(line):
    """The normalized package name a requirement line installs; None if it has no name."""
    match = _REQUIREMENT_NAME.match(line.strip())
    return re.sub(r"[-_.]+", "-", match.group(0)).lower() if match else None


def filter_protected_requirements(requirements_text):
    kept, dropped = [], []
    for line in _logical_lines(requirements_text or ""):
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        name = requirement_name(stripped)
        if name is None:
            raise ValueError(f"Unrecognised requirement line: {stripped[:80]!r}")
        (dropped if name in PROTECTED_PACKAGES else kept).append(stripped)
    return "\n".join(kept), dropped


def normalize_mlflow_requirements(requirements):
    """Keep model dependencies while aligning generated packages to platform MLflow."""
    kept = [line for line in (requirements or []) if requirement_name(line) not in MLFLOW_FAMILY]
    return [*kept, f"mlflow=={MLFLOW_VERSION}"]


def filter_mlflow_requirements(requirements_text):
    """Exclude archive MLflow pins when validating in the platform's own packager process."""
    kept = []
    for line in _logical_lines(requirements_text or ""):
        stripped = line.strip()
        if stripped and not stripped.startswith("#") and requirement_name(stripped) not in MLFLOW_FAMILY:
            kept.append(stripped)
    return "\n".join(kept)


def write_pytorch_cpu_requirements(workspace, requirements_text):
    """Stage exact CPU pins for installation from the platform's PyTorch index."""
    pins = []
    for line in requirements_text.splitlines():
        if requirement_name(line) != "torch":
            continue
        requirement = Requirement(line.split("#", 1)[0].strip())
        for specifier in requirement.specifier:
            if specifier.operator == "==" and "+" in specifier.version:
                version = Version(specifier.version)
                if version.local == "cpu":
                    pins.append(f"torch=={version}")
    if not pins:
        return None
    path = workspace / "pytorch-cpu-requirements.txt"
    path.write_text("\n".join(pins) + "\n", encoding="utf-8")
    return path


def render_dockerfile(
    base_image, *, has_requirements, pytorch_cpu_requirements=None, has_transformer=False, has_calibration=False,
    has_input_rules=False,
):
    """The serving-image Dockerfile. A failed ``pip install`` fails the build."""
    lines = [f"FROM {base_image}", "USER root"]
    if has_transformer:
        lines.append(
            'RUN test "$MLOPS_TRANSFORMER_RUNTIME" = "1" || (echo "Serving base image lacks Transformer support" && exit 1)'
        )
    if has_requirements:
        pinned = "|".join(sorted(name.replace("-", "[-_]") for name in PROTECTED_PACKAGES))
        lines += [
            "COPY requirements.txt /tmp/requirements.txt",
            f"RUN pip freeze | grep -i -E '^({pinned})==' > /tmp/constraints.txt || true",
        ]
        install = "pip install --no-cache-dir -c /tmp/constraints.txt -r /tmp/requirements.txt"
        if pytorch_cpu_requirements:
            requirements_path = f"/tmp/{pytorch_cpu_requirements.name}"
            lines.append(f"COPY {pytorch_cpu_requirements.name} {requirements_path}")
            options = " ".join(PYTORCH_CPU_PIP_OPTIONS)
            install = f"pip install --no-cache-dir {options} -r {requirements_path} && {install}"
        lines.append(f"RUN {install}")
    if has_input_rules:
        lines.extend([
            'RUN test "$MLOPS_INPUT_RULES_RUNTIME" = "1"',
            "COPY mlops_input_rules.py /app/mlops_input_rules.py",
            "ENV MLOPS_HAS_INPUT_RULES=1",
        ])
    if has_calibration:
        lines.extend([
            'RUN test "$MLOPS_CALIBRATION_RUNTIME" = "1"',
            "COPY mlops_calibration.py /app/mlops_calibration.py",
            "ENV MLOPS_HAS_CALIBRATION=1",
        ])
    lines.append("COPY model /app/model_artifact")
    if has_transformer:
        lines.extend([
            "COPY serving-transformer/mlops_transformer.py /app/mlops_transformer.py",
            "COPY serving-transformer/manifest.json /app/serving-transformer.json",
            "ENV MLOPS_HAS_TRANSFORMER=1",
        ])
    return "\n".join(lines) + "\n"


_SERVING_BASE_IMAGE_ENV = {
    "machine-learning-serving": "ML_SERVING_BASE_IMAGE",
    "deep-learning-serving": "DL_SERVING_BASE_IMAGE",
}


def serving_base_image(serving_image, harbor_url="", environment=None):
    env = os.environ if environment is None else environment
    env_key = _SERVING_BASE_IMAGE_ENV.get(serving_image)
    if env_key:
        override = str(env.get(env_key, "")).strip()
        if override:
            return override
    harbor_url = (harbor_url or "").strip().rstrip("/")
    if harbor_url:
        return f"{harbor_url}/mlops-paas/{serving_image}:latest"
    prefix = str(env.get("LOCAL_IMAGE_PREFIX", "")).strip()
    tag = str(env.get("LOCAL_IMAGE_TAG", "local")).strip() or "local"
    return f"{prefix}mlops-paas-{serving_image}:{tag}"


def write_build_context(workspace, base_image, requirements_text, detail):
    """Write the Dockerfile and requirements.txt; return the requirements actually used."""
    kept, dropped = filter_protected_requirements(requirements_text)
    for line in dropped:
        detail(f"Ignoring requirement that would replace the serving stack: {line}")
    has_calibration = (workspace / "model" / "calibration.json").is_file()
    if has_calibration:
        module = Path(__file__).with_name("mlops_calibration.py")
        (workspace / module.name).write_bytes(module.read_bytes())
    schema = workspace / "model" / "input_schema.json"
    has_input_rules = schema.is_file() and read_rules(schema) is not None
    if has_input_rules:
        module = Path(__file__).with_name("mlops_input_rules.py")
        (workspace / module.name).write_bytes(module.read_bytes())
    dockerfile = render_dockerfile(
        base_image,
        has_requirements=bool(kept),
        pytorch_cpu_requirements=write_pytorch_cpu_requirements(workspace, kept),
        has_transformer=(workspace / "serving-transformer").is_dir(),
        has_calibration=has_calibration,
        has_input_rules=has_input_rules,
    )
    (workspace / "Dockerfile").write_text(dockerfile, encoding="utf-8")
    (workspace / "requirements.txt").write_text((kept + "\n") if kept else "\n", encoding="utf-8")
    return kept


def resolve_build_platform(docker_client, base_image, environment=None):
    env = os.environ if environment is None else environment
    explicit = str(env.get("DOCKER_DEFAULT_PLATFORM", "")).strip()
    if explicit:
        return explicit
    try:
        attrs = docker_client.images.get(base_image).attrs or {}
        os_name = str(attrs.get("Os") or "").strip()
        arch = str(attrs.get("Architecture") or "").strip()
        if os_name and arch:
            return f"{os_name}/{arch}"
    except Exception:
        pass
    return None


def build_image(
    *,
    workspace,
    build_id,
    requirements_text,
    serving_image,
    image_label,
    docker_module,
    environment,
    image_reference,
    detail,
):
    docker_client = docker_module.from_env()
    harbor_url = environment.get("HARBOR_REGISTRY_URL", "").strip().rstrip("/")
    harbor_user = environment.get("HARBOR_USERNAME", "").strip()
    harbor_pass = environment.get("HARBOR_PASSWORD", "").strip()
    if harbor_url and harbor_user and harbor_pass:
        detail(f"Logging into Harbor registry at {harbor_url}...")
        docker_client.login(username=harbor_user, password=harbor_pass, registry=harbor_url)

    base_image = serving_base_image(serving_image, harbor_url, environment=environment)
    write_build_context(workspace, base_image, requirements_text, detail)
    image_tag = image_reference(build_id)
    build_kwargs = {"path": str(workspace), "tag": image_tag, "rm": True, "decode": True}
    build_platform = resolve_build_platform(docker_client, base_image, environment=environment)
    if build_platform:
        build_kwargs["platform"] = build_platform
        detail(f"Building {image_label}Docker image {image_tag} ({build_platform}) from workspace {workspace}...")
    else:
        detail(f"Building {image_label}Docker image {image_tag} from workspace {workspace}...")
    for line in docker_client.api.build(**build_kwargs):
        if "stream" in line:
            detail(line["stream"].strip())
        elif "errorDetail" in line:
            raise RuntimeError(line["errorDetail"].get("message", "Unknown Docker build error"))
    detail(f"{image_label}Docker image {image_tag} built successfully!")
    if harbor_url and harbor_user and harbor_pass and image_tag.startswith(f"{harbor_url}/"):
        detail(f"Pushing {image_label}image {image_tag} to Harbor...")
        for line in docker_client.images.push(image_tag, stream=True, decode=True):
            if "status" in line:
                detail(line.get("status", ""))
            elif "errorDetail" in line:
                raise RuntimeError(line["errorDetail"].get("message", "Failed to push image to Harbor"))
        detail(f"{image_label}image successfully pushed to Harbor!")
