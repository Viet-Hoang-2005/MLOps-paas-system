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
BAF_S3 = "baf-mlp/1701/S3/age"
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


def members(kind, include_s3, baf_s3):
    if kind == "provision":
        if baf_s3:
            # The sealed BAF initial_train.csv alone exceeds 96 MiB.
            return (*PROVISION, *(f"baf-mlp/{name}" for name in PROVISION)), 208 * 1024**2
        return PROVISION, MAX_BYTES
    names = list(PUBLIC)
    if include_s3:
        names.extend(f"{S3}/{name}" for name in EPISODE_FILES)
    if baf_s3:
        names.append("baf-mlp/feature_schema.json")
        names.extend(f"{BAF_S3}/{name}" for name in EPISODE_FILES)
    return names, MAX_BYTES


def configuration(model, champion, provision, mount):
    recipe = {name: digest(regular_file(provision, provision / "recipe" / name)) for name in RECIPE}
    return [{
        "champion_id": champion, "model": model, "lock": "/rq1/public/pilot-config.lock.json",
        "baseline": f"{mount}/baseline/manifest.json", "automation_snapshot": f"{mount}/snapshot",
        "automation_recipe": f"{mount}/recipe",
        "recipe_id": hashlib.sha256(json.dumps(recipe, sort_keys=True, separators=(",", ":")).encode()).hexdigest(),
    }]


def package(output, pilot, provision, project, champion, *, include_s3=False, baf_s3=None):
    from replay.ct_evaluator import Delivery

    periods = {EPISODE: (project, KEYS)}
    if include_s3:
        periods[S3] = (project, ("pilot-s3-1701-age",))
    catalogs = {
        "public": {project: {}},
        "provision": {project: configuration("diabetes-logreg", champion, provision, "/rq1/provision")},
    }
    if baf_s3:
        source, baf_project, baf_champion = baf_s3
        if baf_project == project or baf_champion == champion:
            raise ValueError("BAF requires its own project and Champion.")
        baf = Path(source)
        periods[BAF_S3] = (baf_project, ("pilot-baf-s3-1701-age",))
        catalogs["public"][baf_project] = {}
        catalogs["provision"][baf_project] = configuration("baf-mlp", baf_champion, baf, "/rq1/provision/baf-mlp")
    for episode, (owner, keys) in periods.items():
        manifest = Delivery(pilot / "pilot-public" / episode, pilot / "pilot-private" / episode).source.manifest
        if manifest["episode"] != episode or manifest["scope"] != "pilot":
            raise ValueError("Unexpected Pilot episode.")
        for key in keys:
            catalogs["public"][owner][key] = {"episode": episode, "checksum": manifest["sha256"]}
    output.mkdir(parents=True, exist_ok=False)
    repo_replay = Path(__file__).parent
    for kind in MEMBERS:
        files = {}
        names, limit = members(kind, include_s3, baf_s3)
        for name in names:
            source = baf if name.startswith("baf-mlp/") else provision
            if kind == "provision":
                root, relative = source, name.removeprefix("baf-mlp/")
            elif name.rpartition("/")[0] in periods:
                root, relative = pilot / "pilot-public", name
            elif name.endswith("/feature_schema.json"):
                root, relative = source, "recipe/feature_schema.json"
            else:
                root, relative = repo_replay, name
            files[name] = regular_file(root, root / relative)
        catalog = output / f"{kind}-catalog.json"
        catalog.write_text(json.dumps(catalogs[kind], sort_keys=True), encoding="utf-8")
        files["catalog.json"] = catalog
        if sum(path.stat().st_size for path in files.values()) > limit:
            raise ValueError("Replay archive exceeds size limit.")
        bundle = output / f"{kind}.tar.gz"
        with tarfile.open(bundle, "x:gz") as archive:
            for name, path in files.items():
                archive.add(path, arcname=name, recursive=False)
        if bundle.stat().st_size > MAX_BYTES:
            raise ValueError("Compressed Replay archive exceeds size limit.")
        print(f"{kind}={digest(bundle)}")


def fetch(kind, destination, *, include_s3=False, baf_s3=False):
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
            names, limit = members(kind, include_s3, baf_s3)
            missing = {*names, "catalog.json"}
            size = 0
            for member in archive:
                size += member.size
                if member.name not in missing or size > limit or not member.isfile():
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
    pack.add_argument("--baf-s3", nargs=3, metavar=("PROVISION", "PROJECT", "CHAMPION"))
    download = commands.add_parser("fetch")
    download.add_argument("kind", choices=MEMBERS)
    download.add_argument("destination", type=Path)
    download.add_argument("--baf-s3", action="store_true", help="Require Pilot BAF S3/age alongside Diabetes S0.")
    for command in (pack, download):
        command.add_argument("--include-s3", action="store_true", help="Require Pilot Diabetes S3/age alongside S0.")
    args = parser.parse_args()
    if args.command == "package":
        package(args.output, args.pilot, args.provision, args.project, args.champion,
                include_s3=args.include_s3, baf_s3=args.baf_s3)
    else:
        fetch(args.kind, args.destination, include_s3=args.include_s3, baf_s3=args.baf_s3)


if __name__ == "__main__":
    main()
