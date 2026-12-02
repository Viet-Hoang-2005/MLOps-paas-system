import csv
import hashlib
import io
from pathlib import Path
from typing import Any

from rest_framework.exceptions import ValidationError

MAX_SOURCE_CODE_BYTES = 5 * 1024 * 1024  # 5 MB
MAX_REFERENCE_DATA_BYTES = 500 * 1024**2


class _CSVReader(io.RawIOBase):
    def __init__(self, source, limit, error_key):
        self.source = source
        self.limit = limit
        self.error_key = error_key
        self.size = 0
        self.digest = hashlib.sha256()

    def readable(self):
        return True

    def readinto(self, buffer):
        chunk = self.source.read(min(len(buffer), self.limit - self.size + 1))
        self.size += len(chunk)
        if self.size > self.limit:
            raise ValidationError({self.error_key: "CSV exceeds the allowed size."})
        self.digest.update(chunk)
        buffer[:len(chunk)] = chunk
        return len(chunk)


def _csv_lines(text, error_key):
    while line := text.readline(1024**2 + 1):
        if len(line) > 1024**2:
            raise ValidationError({error_key: "CSV lines must have at most 1,048,576 characters."})
        yield line


def validate_reference_data_stream(name, source, size, *, error_key="reference_data"):
    """Validate and hash a CSV without owning or buffering the source."""
    filename = _csv_filename(name, error_key)
    if not 0 < size <= MAX_REFERENCE_DATA_BYTES:
        raise ValidationError({error_key: f"CSV must be between 1 byte and {MAX_REFERENCE_DATA_BYTES // 1024**2} MiB."})
    reader = _CSVReader(source, size, error_key)
    with io.TextIOWrapper(io.BufferedReader(reader), encoding="utf-8-sig", newline="") as text:
        validate_csv_lines(_csv_lines(text, error_key), error_key)
    if reader.size != size:
        raise ValidationError({error_key: "CSV does not match its declared size."})
    return filename, reader.digest.hexdigest()


def _csv_filename(name, error_key):
    filename = Path(name.replace("\\", "/")).name
    if Path(filename).suffix.lower() != ".csv" or len(filename) > 255:
        raise ValidationError({error_key: "Upload a CSV (.csv) file with a valid filename."})
    return filename


def validate_source_code_content(name: str, content: bytes, error_key: str = "source_code") -> str:
    """Validate that content is valid UTF-8 Python text under 5 MB."""
    filename = Path(name.replace("\\", "/")).name
    if not filename.lower().endswith(".py") or len(filename) > 255:
        raise ValidationError({error_key: "Upload a Python (.py) file with a valid filename."})
    if len(content) > MAX_SOURCE_CODE_BYTES:
        raise ValidationError(
            {error_key: f"Source code file must be at most {MAX_SOURCE_CODE_BYTES // (1024 * 1024)} MiB."}
        )
    if len(content) == 0:
        raise ValidationError({error_key: "Source code file cannot be empty."})
    try:
        text = content.decode("utf-8")
        if "\x00" in text:
            raise ValidationError({error_key: "Source code file cannot contain binary null bytes."})
        if not text.strip():
            raise ValidationError({error_key: "Source code file cannot be empty."})
    except UnicodeDecodeError as exc:
        raise ValidationError({error_key: "Source code file must be valid UTF-8 text."}) from exc
    return filename


def validate_source_code_file(upload) -> str:
    """Validate that upload is a UTF-8 Python file under 5 MB."""
    name = Path(getattr(upload, "name", "source_code.py").replace("\\", "/")).name
    try:
        content = upload.read(MAX_SOURCE_CODE_BYTES + 1)
        return validate_source_code_content(name, content, error_key="source_code_file")
    finally:
        upload.seek(0)


def validate_reference_data_content(name: str, content: bytes, error_key: str = "reference_data") -> tuple[str, str]:
    """Validate an in-memory UTF-8 CSV.

    Returns (filename, 'csv').
    """
    filename = _csv_filename(name, error_key)

    if len(content) > MAX_REFERENCE_DATA_BYTES:
        raise ValidationError(
            {error_key: f"Reference data file must be at most {MAX_REFERENCE_DATA_BYTES // (1024 * 1024)} MiB."}
        )
    if len(content) == 0:
        raise ValidationError({error_key: "Reference data file cannot be empty."})

    with io.TextIOWrapper(io.BytesIO(content), encoding="utf-8-sig", newline="") as stream:
        validate_csv_lines(stream, error_key)
    return filename, "csv"


def validate_csv_lines(lines, error_key):
    def checked_lines():
        for line in lines:
            if "\x00" in line:
                raise ValidationError({error_key: "CSV file cannot contain binary null bytes."})
            yield line

    try:
        rows = csv.reader(checked_lines(), strict=True)
        header = next(rows, None)
        if not header or any(not col.strip() for col in header) or len(set(header)) != len(header):
            raise ValidationError({error_key: "CSV must contain a header row with unique, non-empty column names."})
        count = 0
        for row in rows:
            if not row:
                continue
            if len(row) != len(header):
                raise ValidationError(
                    {error_key: "All CSV data rows must have the same number of columns as the header."}
                )
            count += 1
        if count == 0:
            raise ValidationError({error_key: "CSV must contain at least one row of data."})
    except ValidationError:
        raise
    except (UnicodeDecodeError, csv.Error) as exc:
        raise ValidationError({error_key: f"Invalid CSV file format: {exc}"})


def validate_reference_data_file(upload) -> tuple[str, str]:
    """Validate an uploaded CSV and return its filename and SHA-256."""
    name = Path(getattr(upload, "name", "reference_data.csv").replace("\\", "/")).name
    try:
        return validate_reference_data_stream(name, upload, upload.size, error_key="reference_data_file")
    finally:
        upload.seek(0)


def parse_reference_preview_stream(stream, filename: str, max_rows: int = 100) -> dict[str, Any]:
    """Stream CSV bytes without buffering the full payload in RAM and extract first max_rows rows."""
    rows = []
    total_rows = 0
    source = _CSVReader(stream, MAX_REFERENCE_DATA_BYTES, "reference_data")
    with io.TextIOWrapper(io.BufferedReader(source), encoding="utf-8-sig", errors="replace", newline="") as text:
        reader = csv.reader(_csv_lines(text, "reference_data"))
        header = next(reader, [])
        for row in reader:
            if not row:
                continue
            total_rows += 1
            if len(rows) < max_rows:
                rows.append(row)
    return {
        "filename": filename,
        "format": "csv",
        "columns": header,
        "rows": rows,
        "total_rows": total_rows,
    }


def parse_reference_preview(data_bytes: bytes, filename: str, max_rows: int = 100) -> dict[str, Any]:
    """Extract schema and first max_rows rows from CSV bytes."""
    return parse_reference_preview_stream(io.BytesIO(data_bytes), filename, max_rows=max_rows)
