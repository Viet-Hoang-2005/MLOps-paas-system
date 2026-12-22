export type SpacingScale =
  | "none"
  | "tight"
  | "inline"
  | "group"
  | "section"
  | "page"
  | "relaxed";

export const GAP_CLASSES: Record<SpacingScale, string> = {
  none: "gap-0",
  tight: "gap-tight",
  inline: "gap-inline",
  group: "gap-group",
  section: "gap-section",
  page: "gap-page",
  relaxed: "gap-relaxed",
};
