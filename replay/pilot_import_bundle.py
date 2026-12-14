"""Transfer only the aggregate report and the scored results referenced by its indexes."""

import argparse
import hashlib
import json
import os
import tarfile
import tempfile
from pathlib import Path, PurePosixPath

MAX_BYTES = 64 * 1024**2
SUMMARY_FILES = ("summary.json", "cells.csv", "paired.csv")


def regular_file(root, path):
    if path.is_symlink() or not path.is_file() or not path.resolve().is_relative_to(root.resolve()):
        raise ValueError(f"Invalid bundle file: {path.name}")
    return path


def export(summary, indexes, output):
    files = {
        f"summary/{name}": regular_file(summary, summary / name) for name in SUMMARY_FILES
    }
    for number, index in enumerate(indexes):
        root = index.parent
        files[f"run-{number}/run-index.json"] = regular_file(root, index)
        for entry in json.loads(index.read_bytes())["cells"]:
            if entry["status"] != "COMPLETED":
                continue
            result = regular_file(root, root / entry["result"])
            if result.name != "result.json" or hashlib.sha256(result.read_bytes()).hexdigest() != entry["result_sha256"]:
                raise ValueError("Invalid scored result.")
            files[f"run-{number}/{result.relative_to(root).as_posix()}"] = result
            timing = result.with_name("timing.json")
            if timing.exists():
                files[f"run-{number}/{timing.relative_to(root).as_posix()}"] = regular_file(root, timing)
    if sum(path.stat().st_size for path in files.values()) > MAX_BYTES:
        raise ValueError("Pilot transfer exceeds the job size limit.")
    with tarfile.open(output, "x:gz") as archive:
        for name, path in files.items():
            archive.add(path, arcname=name, recursive=False)
    with output.open("rb") as stream:
        print(f"bundle_sha256={hashlib.file_digest(stream, 'sha256').hexdigest()}")
    print(f"summary_sha256={hashlib.sha256(files['summary/summary.json'].read_bytes()).hexdigest()}")


def fetch(destination):
    import requests

    with tempfile.TemporaryFile() as payload:
        digest = hashlib.sha256()
        size = 0
        try:
            with requests.get(os.environ["PILOT_BUNDLE_URL"], stream=True, timeout=(10, 30)) as response:
                response.raise_for_status()
                for chunk in response.iter_content(1024 * 1024):
                    size += len(chunk)
                    if size > MAX_BYTES:
                        raise ValueError("Pilot transfer exceeds the job size limit.")
                    digest.update(chunk)
                    payload.write(chunk)
        except requests.RequestException:
            raise SystemExit("Failed to download Pilot transfer.") from None
        if digest.hexdigest() != os.environ["PILOT_BUNDLE_SHA256"]:
            raise ValueError("Pilot transfer checksum mismatch.")
        payload.seek(0)
        with tarfile.open(fileobj=payload, mode="r:gz") as archive:
            seen = set()
            size = 0
            for member in archive:
                path = PurePosixPath(member.name)
                size += member.size
                if size > MAX_BYTES or len(seen) >= 4096 or not member.isfile() or member.name in seen:
                    raise ValueError("Invalid Pilot transfer member.")
                if len(path.parts) < 2 or path.parts[0] not in {"summary", "run-0", "run-1"}:
                    raise ValueError("Unexpected Pilot transfer path.")
                archive.extract(member, destination, filter="data")
                seen.add(member.name)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    pack = commands.add_parser("export")
    pack.add_argument("summary", type=Path)
    pack.add_argument("output", type=Path)
    pack.add_argument("--run-index", type=Path, action="append", required=True)
    download = commands.add_parser("fetch")
    download.add_argument("destination", type=Path)
    args = parser.parse_args()
    if args.command == "fetch":
        fetch(args.destination)
    else:
        if len(args.run_index) != 2:
            parser.error("Provide the Diabetes and BAF run indexes.")
        export(args.summary, args.run_index, args.output)


if __name__ == "__main__":
    main()
