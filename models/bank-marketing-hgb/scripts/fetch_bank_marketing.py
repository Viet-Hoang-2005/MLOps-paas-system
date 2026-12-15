"""Fetch the UCI Bank Marketing CSV for the third model and verify it against data-source.json.

Standard library only. Reads exactly one named member of the nested archives, never extracts to disk.
The raw data stays out of Git: the default destination is under data/, which .gitignore covers.

    python models/bank-marketing-hgb/scripts/fetch_bank_marketing.py
    python models/bank-marketing-hgb/scripts/fetch_bank_marketing.py --zip path/to/bank.zip
"""

import argparse
import hashlib
import io
import json
import os
import tempfile
import zipfile
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

SOURCE = json.loads((Path(__file__).resolve().parent.parent / "data-source.json").read_text(encoding="utf-8"))
DEFAULT_DESTINATION = Path("data/third-model/bank-marketing")
MAX_ZIP = 4 * 1024**2
MAX_CSV = 16 * 1024**2


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def download(source=SOURCE):
    url = urlsplit(source["download_url"])
    if url.scheme != "https" or url.hostname != source["download_host"]:
        raise SystemExit("The download URL is not the pinned https host.")
    request = Request(source["download_url"], headers={"User-Agent": "mlops-paas-data-fetch"})
    with urlopen(request, timeout=60) as response:  # scheme and host are pinned above
        if urlsplit(response.geturl()).hostname != source["download_host"]:
            raise SystemExit("The download was redirected to another host.")
        data = response.read(MAX_ZIP + 1)
    if len(data) > MAX_ZIP:
        raise SystemExit("The download is larger than expected.")
    return data


def member(archive, name, limit):
    """Read one named member. The declared size is checked first, then the real size."""
    try:
        info = archive.getinfo(name)
    except KeyError:
        raise SystemExit(f"The archive has no {name}.") from None
    if info.file_size > limit:
        raise SystemExit(f"{name} is larger than expected.")
    data = archive.read(info)
    if len(data) > limit:
        raise SystemExit(f"{name} is larger than expected.")
    return data


def extract(zip_bytes, source=SOURCE):
    """Return the verified CSV bytes from the nested archives."""
    if sha256(zip_bytes) != source["zip_sha256"]:
        raise SystemExit("The archive SHA-256 does not match data-source.json.")
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as outer:
        inner = member(outer, source["inner_zip"], MAX_ZIP)
        if sha256(inner) != source["inner_zip_sha256"]:
            raise SystemExit("The nested archive SHA-256 does not match data-source.json.")
        with zipfile.ZipFile(io.BytesIO(inner)) as nested:
            data = member(nested, source["member"], MAX_CSV)
    if sha256(data) != source["sha256"] or len(data) != source["bytes"]:
        raise SystemExit("The CSV SHA-256 does not match data-source.json.")
    return data


def fetch(destination, *, zip_path=None, source=SOURCE, download=download):
    target = Path(destination) / Path(source["member"]).name
    if target.exists():
        if sha256(target.read_bytes()) != source["sha256"]:
            raise SystemExit(f"{target} exists with a different checksum. Move it away and run again.")
        return target
    data = extract(Path(zip_path).read_bytes() if zip_path else download(source), source)
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as stream:
        stream.write(data)
    os.replace(stream.name, target)
    return target


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--destination", type=Path, default=DEFAULT_DESTINATION)
    parser.add_argument("--zip", type=Path, help="Use a local copy of the archive instead of downloading it.")
    args = parser.parse_args()
    print(fetch(args.destination, zip_path=args.zip))


if __name__ == "__main__":
    main()
