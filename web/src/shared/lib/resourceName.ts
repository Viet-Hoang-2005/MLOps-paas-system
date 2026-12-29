export const DISPLAY_NAME_MAX_LENGTH = 128;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256_RE = /^[0-9a-f]{64}$/i;
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;

export type DisplayNameValidationError = "empty" | "tooLong" | "controlChars";

export function shortenResourceId(value: string, maxLength?: number): string {
  if (maxLength !== undefined) {
    return value.length > maxLength ? value.slice(0, maxLength) : value;
  }
  if (SHA256_RE.test(value)) return value.slice(0, 7);
  if (UUID_RE.test(value)) return value.slice(0, 8);
  return value;
}

export function defaultDisplayName(prefix: string, id: string): string {
  const compact = id.replace(/-/g, "").slice(0, 8).toLowerCase();
  return `${prefix}-${compact}`;
}

export function formatResourceLabel(name: string, id: string): string {
  const shortId = shortenResourceId(id);
  const trimmed = name.trim();
  if (!trimmed) return shortId;
  return `${trimmed} · ${shortId}`;
}

export function validateDisplayNameInput(
  raw: string,
): DisplayNameValidationError | null {
  if (CONTROL_CHAR_RE.test(raw)) return "controlChars";
  const trimmed = raw.trim();
  if (!trimmed) return "empty";
  if (trimmed.length > DISPLAY_NAME_MAX_LENGTH) return "tooLong";
  return null;
}
