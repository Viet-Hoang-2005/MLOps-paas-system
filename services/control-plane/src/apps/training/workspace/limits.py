"""Size limits for mutable Input and its immutable ZIP snapshot."""

MAX_WORKSPACE_CSV = 500 * 1024**2
MAX_WORKSPACE_INPUT = 1024**3
# Allow for ZIP metadata and compression overhead at the Input limit.
MAX_INPUT_ARCHIVE = MAX_WORKSPACE_INPUT + 32 * 1024**2
MAX_CSV_PREVIEW = 1024**2
