import { useEffect } from "react";

export const APP_TITLE = "MLlife";

const TITLE_SEPARATOR = " · ";

let baseTitle = APP_TITLE;
let overrideTitle: string | null = null;

function applyDocumentTitle() {
  if (typeof document === "undefined") return;
  document.title = overrideTitle ?? baseTitle;
}

export function formatDocumentTitle(
  parts: ReadonlyArray<string | null | undefined>,
): string {
  const cleaned: string[] = [];
  for (const part of parts) {
    const trimmed = part?.trim();
    if (!trimmed) continue;
    if (cleaned[cleaned.length - 1] === trimmed) continue;
    cleaned.push(trimmed);
  }
  if (cleaned[cleaned.length - 1] !== APP_TITLE) {
    cleaned.push(APP_TITLE);
  }
  return cleaned.join(TITLE_SEPARATOR);
}

export function setBaseDocumentTitle(
  parts: ReadonlyArray<string | null | undefined>,
) {
  baseTitle = formatDocumentTitle(parts);
  applyDocumentTitle();
}

export function useDocumentTitle(
  parts: ReadonlyArray<string | null | undefined> | null,
) {
  const formatted = parts ? formatDocumentTitle(parts) : null;

  useEffect(() => {
    if (!formatted) {
      if (overrideTitle !== null) {
        overrideTitle = null;
        applyDocumentTitle();
      }
      return;
    }

    overrideTitle = formatted;
    applyDocumentTitle();

    return () => {
      if (overrideTitle === formatted) {
        overrideTitle = null;
        applyDocumentTitle();
      }
    };
  }, [formatted]);
}
