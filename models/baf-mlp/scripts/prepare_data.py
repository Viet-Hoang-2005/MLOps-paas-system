"""Split Base.csv into CSV parts that fit the Workspace upload limit."""

import argparse
import csv
import io
from pathlib import Path

PART_BYTES = 80 * 1024**2


def split_csv(source: Path, output: Path) -> list[Path]:
    output.mkdir(parents=True, exist_ok=True)
    if any(output.glob("Base-*.csv")):
        raise ValueError("Choose an output directory without existing BAF parts.")
    paths = []
    buffer = io.StringIO()
    writer = csv.writer(buffer)

    def encode(row):
        buffer.seek(0)
        buffer.truncate()
        writer.writerow(row)
        return buffer.getvalue().encode("utf-8")

    with source.open(encoding="utf-8-sig", newline="") as handle:
        rows = csv.reader(handle)
        header = encode(next(rows))
        destination = None
        try:
            for row in rows:
                payload = encode(row)
                if len(header) + len(payload) > PART_BYTES:
                    raise ValueError("A CSV record exceeds the part size limit.")
                if destination is None or destination.tell() + len(payload) > PART_BYTES:
                    if destination is not None:
                        destination.close()
                    path = output / f"Base-{len(paths) + 1:03}.csv"
                    destination = path.open("xb")
                    paths.append(path)
                    destination.write(header)
                destination.write(payload)
        except BaseException:
            if destination is not None:
                destination.close()
            for path in paths:
                path.unlink(missing_ok=True)
            raise
        finally:
            if destination is not None:
                destination.close()
    if not paths:
        raise ValueError("Base.csv must contain data records.")
    return paths


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    for path in split_csv(args.source, args.output):
        print(path)
