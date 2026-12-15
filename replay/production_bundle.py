"""Prepare and fetch checksum-pinned production Replay bundles."""

import argparse
import hashlib
import json
import os
import re
import tarfile
import tempfile
from contextlib import closing
from pathlib import Path

from replay.pilot_import_bundle import regular_file

EPISODE = "diabetes-logreg/1701/S0/base"
S3 = "diabetes-logreg/1701/S3/age"
EPISODE_FILES = ("manifest.json", "samples.csv", "reference.csv")
KEYS = ("pilot-s0-1701-step", "pilot-s0-1701-auto", "pilot-s0-1701-demo")
RECIPE = ("train.py", "config.json", "feature_schema.json", "requirements.txt")
PUBLIC = (
    "rq1-design-v1.json", "pilot-config.lock.json", "diabetes-logreg/feature_schema.json",
    *(f"{EPISODE}/{name}" for name in EPISODE_FILES),
)
PROVISION = (
    *(f"baseline/{name}" for name in ("manifest.json", "reference.csv", "calibration.csv", "label_mapping.json")),
    *(f"snapshot/{name}" for name in (
        "manifest.json", "initial_train.csv", "validation.csv", "calibration.csv", "reference.csv",
        "historical_holdout.csv",
    )),
    *(f"recipe/{name}" for name in RECIPE),
)
MEMBERS = {"public": PUBLIC, "provision": PROVISION}
MAX_BYTES = 96 * 1024**2


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def members(kind, include_s3):
    if kind == "public" and include_s3:
        return (*PUBLIC, *(f"{S3}/{name}" for name in EPISODE_FILES))
    return MEMBERS[kind]


def package(output, pilot, provision, project, champion, *, include_s3=False):
    from replay.ct_evaluator import Delivery

    periods = {EPISODE: KEYS}
    if include_s3:
        periods[S3] = ("pilot-s3-1701-age",)
    catalog_entries = {}
    for episode, keys in periods.items():
        manifest = Delivery(pilot / "pilot-public" / episode, pilot / "pilot-private" / episode).source.manifest
        if manifest["episode"] != episode or manifest["scope"] != "pilot":
            raise ValueError("Unexpected Pilot episode.")
        for key in keys:
            catalog_entries[key] = {"episode": episode, "checksum": manifest["sha256"]}
    recipe = {name: digest(regular_file(provision, provision / "recipe" / name)) for name in RECIPE}
    catalogs = {
        "public": {project: catalog_entries},
        "provision": {project: [{
            "champion_id": champion, "model": "diabetes-logreg", "lock": "/rq1/public/pilot-config.lock.json",
            "baseline": "/rq1/provision/baseline/manifest.json", "automation_snapshot": "/rq1/provision/snapshot",
            "automation_recipe": "/rq1/provision/recipe",
            "recipe_id": hashlib.sha256(json.dumps(recipe, sort_keys=True, separators=(",", ":")).encode()).hexdigest(),
        }]},
    }
    output.mkdir(parents=True, exist_ok=False)
    repo_replay = Path(__file__).parent
    for kind in MEMBERS:
        files = {}
        for name in members(kind, include_s3):
            if kind == "provision":
                root, relative = provision, name
            elif name.rpartition("/")[0] in periods:
                root, relative = pilot / "pilot-public", name
            elif name.endswith("/feature_schema.json"):
                root, relative = provision, "recipe/feature_schema.json"
            else:
                root, relative = repo_replay, name
            files[name] = regular_file(root, root / relative)
        catalog = output / f"{kind}-catalog.json"
        catalog.write_text(json.dumps(catalogs[kind], sort_keys=True), encoding="utf-8")
        files["catalog.json"] = catalog
        if sum(path.stat().st_size for path in files.values()) > MAX_BYTES:
            raise ValueError("Replay archive exceeds size limit.")
        bundle = output / f"{kind}.tar.gz"
        with tarfile.open(bundle, "x:gz") as archive:
            for name, path in files.items():
                archive.add(path, arcname=name, recursive=False)
        print(f"{kind}={digest(bundle)}")


def fetch(kind, destination, *, include_s3=False):
    import boto3
    from botocore.config import Config

    expected = os.environ[f"RQ1_{kind.upper()}_SHA256"]
    if not re.fullmatch(r"[0-9a-f]{64}", expected):
        raise ValueError("Invalid Replay archive digest.")
    client = boto3.client("s3", config=Config(connect_timeout=5, read_timeout=20))
    response = client.get_object(Bucket=os.environ["RQ1_BUCKET"], Key=f"research/rq1/phase2/{kind}/{expected}.tar.gz")
    # StreamingBody.__enter__ returns the underlying HTTPResponse, which lacks iter_chunks.
    with closing(response["Body"]) as body, tempfile.TemporaryFile() as payload:
        size = 0
        for chunk in body.iter_chunks(1024 * 1024):
            size += len(chunk)
            if size > MAX_BYTES:
                raise ValueError("Replay archive exceeds size limit.")
            payload.write(chunk)
        payload.seek(0)
        if hashlib.file_digest(payload, "sha256").hexdigest() != expected:
            raise ValueError("Replay archive checksum mismatch.")
        payload.seek(0)
        with tarfile.open(fileobj=payload, mode="r:gz") as archive:
            missing = {*members(kind, include_s3), "catalog.json"}
            size = 0
            for member in archive:
                size += member.size
                if member.name not in missing or size > MAX_BYTES or not member.isfile():
                    raise ValueError("Invalid Replay archive member.")
                archive.extract(member, destination, filter="data")
                missing.remove(member.name)
            if missing:
                raise ValueError("Incomplete Replay archive.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    pack = commands.add_parser("package")
    for name in ("output", "pilot", "provision"):
        pack.add_argument(name, type=Path)
    pack.add_argument("project")
    pack.add_argument("champion")
    download = commands.add_parser("fetch")
    download.add_argument("kind", choices=MEMBERS)
    download.add_argument("destination", type=Path)
    for command in (pack, download):
        command.add_argument("--include-s3", action="store_true", help="Require Pilot Diabetes S3/age alongside S0.")
    args = parser.parse_args()
    if args.command == "package":
        package(args.output, args.pilot, args.provision, args.project, args.champion, include_s3=args.include_s3)
    else:
        fetch(args.kind, args.destination, include_s3=args.include_s3)


if __name__ == "__main__":
    main()
