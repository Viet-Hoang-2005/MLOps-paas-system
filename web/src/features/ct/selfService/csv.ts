import Papa from "papaparse";
import { mapping, schema } from "./fixtures";
import type { DatasetDocument, DatasetRowError, SplitPurpose } from "./types";

export type Csv = { headers: string[]; rows: string[][] };
export async function readCsv(file: File): Promise<Csv> {
  // shortcut: keep fixture previews bounded, stream larger uploads through the dataset API.
  if (file.size > 8 * 1024 * 1024) throw new Error("size");
  const text = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("read"));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(file);
  });
  const { data, errors } = Papa.parse<string[]>(text, {
    skipEmptyLines: "greedy",
    delimitersToGuess: [",", ";", "\t", "|"],
  });
  const [headers, ...rows] = data;
  if (
    errors.length ||
    !headers?.length ||
    !rows.length ||
    rows.length > 50000 ||
    headers.length > 256 ||
    headers.some((h) => !h.trim()) ||
    new Set(headers).size !== headers.length ||
    rows.some((row) => row.length !== headers.length)
  )
    throw new Error("csv");
  return { headers, rows };
}

type Clock = "ordinal_column" | "timestamp_column";
export interface Picks {
  features: string[];
  id: string;
  labelId: string;
  label: string;
  time: string;
  arrival: string;
  clock: Clock;
  labelClock: Clock;
}
export function initialPicks(data: Csv, labels?: Csv): Picks {
  const source = labels ?? data;
  return {
    features: schema.features.map((f) =>
      data.headers.includes(f.name) ? f.name : "",
    ),
    id: data.headers.includes("id") ? "id" : "",
    labelId: labels?.headers.includes("id") ? "id" : "",
    label: source.headers.includes("y") ? "y" : "",
    time: "",
    arrival: "",
    clock: "ordinal_column",
    labelClock: "ordinal_column",
  };
}
export function mapped(p: Picks, join: boolean) {
  const selected = [
    ...p.features,
    p.id,
    p.time,
    ...(join ? [] : [p.arrival, p.label]),
  ].filter(Boolean);
  return Boolean(
    p.label &&
    p.features.every(Boolean) &&
    new Set(selected).size === selected.length &&
    (!join ||
      (p.id &&
        p.labelId &&
        p.label !== p.labelId &&
        p.arrival !== p.label &&
        p.arrival !== p.labelId)),
  );
}

export function prepare(data: Csv, labels: Csv | undefined, p: Picks) {
  const errors: DatasetRowError[] = [];
  function issue(row: number, column: string, code: string, message: string) {
    if (errors.length < 200)
      errors.push({ row: row + 2, column, code, message });
  }
  const byId = new Map<string, string[]>();
  const labelIndex = (labels ?? data).headers;
  labels?.rows.forEach((row, index) => {
    const id = row[labelIndex.indexOf(p.labelId)];
    if (!id.trim() || byId.has(id))
      issue(
        index,
        "label_id",
        "duplicate",
        "Use one non-empty label ID per sample.",
      );
    byId.set(id, row);
  });
  const seen = new Set<string>();
  const columns = [
    "sample_id",
    ...mapping.columns.features.order,
    ...(p.time ? ["event_time"] : []),
    ...(p.arrival ? ["label_time"] : []),
    "y",
  ];
  const featureIndexes = p.features.map((name) => data.headers.indexOf(name));
  let positive = 0;
  let negative = 0;
  const rows = data.rows.map((row, index) => {
    const id = p.id ? row[data.headers.indexOf(p.id)] : String(index + 1);
    if (!id.trim() || seen.has(id))
      issue(
        index,
        "sample_id",
        "duplicate",
        "Use a unique, non-empty sample ID.",
      );
    seen.add(id);
    const target = labels ? byId.get(id) : row;
    const label = target?.[labelIndex.indexOf(p.label)] ?? "";
    if (label === schema.class_mapping[1]) positive++;
    else if (label === schema.class_mapping[0]) negative++;
    else
      issue(
        index,
        "y",
        "label",
        "Supply a matching ID with a yes or no label.",
      );
    const features = featureIndexes.map((i, j) => {
      const value = row[i];
      const feature = schema.features[j];
      if (
        !value.trim() ||
        (feature.kind === "numeric" && !Number.isFinite(Number(value)))
      )
        issue(
          index,
          feature.name,
          "feature",
          "Provide a value of the Version feature type.",
        );
      return value;
    });
    function clock(name: string, type: Clock, value: string) {
      if (
        type === "ordinal_column"
          ? !/^\d+$/.test(value)
          : !Number.isFinite(Date.parse(value))
      )
        issue(
          index,
          name,
          "clock",
          "Use an integer order or an ISO timestamp.",
        );
      return value;
    }
    return [
      id,
      ...features,
      ...(p.time
        ? [clock("event_time", p.clock, row[data.headers.indexOf(p.time)])]
        : []),
      ...(p.arrival
        ? [
            clock(
              "label_time",
              p.labelClock,
              target?.[labelIndex.indexOf(p.arrival)] ?? "",
            ),
          ]
        : []),
      label,
    ];
  });
  labels?.rows.forEach((row, index) => {
    if (!seen.has(row[labelIndex.indexOf(p.labelId)]))
      issue(index, "label_id", "unmatched", "Remove labels without a sample.");
  });
  if (!errors.length && (!positive || positive === rows.length))
    issue(0, "y", "classes", "Include both classes.");
  return { columns, rows, positive, negative, errors };
}

export function splitRules(
  purpose: SplitPurpose | "hash",
): DatasetDocument["splits"] {
  return purpose === "hash"
    ? mapping.splits
    : [{ purpose, rule: { type: "all" } }];
}
export async function digest(text: string) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return [...new Uint8Array(bytes)]
    .map((n) => n.toString(16).padStart(2, "0"))
    .join("");
}
export function documentFor(
  id: string,
  title: string,
  p: Picks,
  purpose: SplitPurpose | "hash",
): DatasetDocument {
  return {
    ...mapping,
    title,
    description: undefined,
    source: { type: "upload", upload_session_id: id },
    format: { ...mapping.format, delimiter: "," },
    columns: {
      ...mapping.columns,
      ignore: [],
      sample_id: { mode: "column", name: "sample_id" },
      event_time: p.time
        ? { mode: p.clock, name: "event_time" }
        : { mode: "row_order" },
      label_time: p.arrival
        ? { mode: p.labelClock, name: "label_time" }
        : { mode: "none" },
    },
    splits: splitRules(purpose),
    limits: { max_rows: 50000, max_bytes: 8388608 },
  };
}
