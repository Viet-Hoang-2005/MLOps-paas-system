import hashlib
import json
import os
import re
import shutil
from pathlib import Path

from packaging.requirements import Requirement
from packaging.utils import canonicalize_name

from src import mlops_transformer
from src.security import validate_archive_structure


def transformer_requirements(requirements_text):
    pins = mlops_transformer.DEPENDENCIES
    kept = []
    for line in requirements_text.splitlines():
        spec = line.partition("#")[0].strip()
        if not spec:
            continue
        requirement = Requirement(spec)
        name = canonicalize_name(requirement.name)
        if name not in pins:
            kept.append(line)
        elif requirement.marker is None or requirement.marker.evaluate():
            if requirement.url or requirement.extras or not requirement.specifier.contains(pins[name]):
                raise ValueError(f"Transformer requires {name}=={pins[name]}, incompatible with {line}.")
    return "\n".join([*kept, *(f"{name}=={version}" for name, version in pins.items())])


def package_transformer(workspace, package_dir, download):
    if Path(os.environ["TRANSFORMER_FILENAME"]).suffix.lower() != ".skops":
        raise ValueError("Transformer must use the .skops format.")
    path = package_dir / "transformer" / "transformer.skops"
    download(os.environ["TRANSFORMER_DOWNLOAD_URL"], path, max_bytes=mlops_transformer.MAX_BYTES)
    payload = mlops_transformer.read_payload(path)
    digest = hashlib.sha256(payload).hexdigest()
    expected = os.environ.get("TRANSFORMER_CHECKSUM", "").lower()
    # Preview uploads can only expose a storage ETag, while Training outputs have SHA-256.
    if re.fullmatch(r"[a-f0-9]{64}", expected) and expected != digest:
        raise ValueError("Transformer SHA-256 differs from the Build snapshot.")
    validate_archive_structure(path, max_uncompressed_bytes=mlops_transformer.MAX_BYTES)
    mlops_transformer.load_raw_schema(package_dir / "input_schema.json")
    mlops_transformer.load_transformer(payload, digest)

    manifest = {"filename": path.name, "format": "skops", "sha256": digest}
    manifest_path = package_dir / "transformer" / "manifest.json"
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
    trusted_dir = workspace / "serving-transformer"
    trusted_dir.mkdir(exist_ok=True)
    shutil.copyfile(manifest_path, trusted_dir / "manifest.json")
    shutil.copyfile(mlops_transformer.__file__, trusted_dir / "mlops_transformer.py")
    return manifest
