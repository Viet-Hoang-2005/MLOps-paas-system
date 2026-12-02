import Papa from "papaparse";

export const CSV_PREVIEW_BYTES = 1024 ** 2;

// The byte limit can cut through a quoted record or a UTF-8 character.
export function completeCsvPreview(prefix: string): string {
  let previous = 0;
  let complete = 0;
  Papa.parse(prefix, {
    delimiter: ",",
    step({ errors, meta }) {
      complete = previous;
      if (!errors.length) previous = meta.cursor;
    },
  });
  return prefix.slice(0, complete);
}

export async function readCsvPreview(url: string, size?: number, signal?: AbortSignal): Promise<string> {
  const requestSample = size === undefined || size > CSV_PREVIEW_BYTES;
  const response = await fetch(url, {
    credentials: "omit",
    headers: requestSample ? { Range: `bytes=0-${CSV_PREVIEW_BYTES - 1}` } : undefined,
    signal: signal ?? AbortSignal.timeout(30000),
  });
  if (!response.ok || !response.body)
    throw new Error(`File download failed (${response.status}).`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let remaining = CSV_PREVIEW_BYTES;
  let prefix = "";
  try {
    while (remaining > 0) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = value.subarray(0, remaining);
      prefix += decoder.decode(chunk, { stream: true });
      remaining -= chunk.length;
    }
  } finally {
    if (remaining === 0) await reader.cancel();
    reader.releaseLock();
  }
  prefix += decoder.decode();
  return (size !== undefined ? requestSample : remaining === 0) ? completeCsvPreview(prefix) : prefix;
}
