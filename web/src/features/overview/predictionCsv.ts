import Papa from "papaparse";

const TARGET_COLUMNS = new Set([
  "label",
  "target",
  "y",
  "class",
  "output",
  "result",
  "category",
]);

export function parsePredictionCsv(text: string) {
  const {
    data: [headers = [], ...data],
    errors,
  } = Papa.parse<string[]>(text, {
    delimitersToGuess: [",", ";", "\t", "|"],
    skipEmptyLines: "greedy",
  });
  const columns = headers.map((header) => header.trim());
  if (
    !data.length ||
    !columns.length ||
    columns.some((column) => !column) ||
    new Set(columns).size !== columns.length ||
    errors.some((error) => error.code !== "UndetectableDelimiter") ||
    data.some((row) => row.length !== columns.length)
  ) {
    return null;
  }
  return {
    rows: data.map((row) =>
      Object.fromEntries(columns.map((column, index) => [column, row[index]])),
    ),
  };
}

const asObject = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

export function predictionInputContract(schema: unknown) {
  const document = asObject(schema);
  const properties = new Map(
    Object.entries(asObject(document?.properties) ?? {}),
  );
  const required = (
    Array.isArray(document?.required) ? document.required : []
  ).filter((name): name is string => typeof name === "string");

  if (!properties.size && Array.isArray(document?.inputs)) {
    for (const entry of document.inputs) {
      const input = asObject(entry);
      if (typeof input?.name !== "string") continue;
      properties.set(input.name, input);
      if (input.required !== false) required.push(input.name);
    }
  }

  return {
    properties,
    required: new Set(required),
    strict: document?.additionalProperties === false,
  };
}

export function isPredictionTarget(
  name: string,
  contract: ReturnType<typeof predictionInputContract>,
) {
  return (
    !contract.properties.has(name) &&
    !contract.required.has(name) &&
    TARGET_COLUMNS.has(name.toLowerCase())
  );
}

export function predictionRow(
  row: Record<string, string>,
  contract: ReturnType<typeof predictionInputContract>,
) {
  let expectedLabel: string | undefined;
  const entries = Object.entries(row).flatMap(([name, raw]) => {
    const knownFeature =
      contract.properties.has(name) || contract.required.has(name);
    if (isPredictionTarget(name, contract)) {
      expectedLabel ??= raw.trim() || undefined;
      return [];
    }
    if (!knownFeature && contract.strict) return [];

    const value = raw.trim();
    const type = asObject(contract.properties.get(name))?.type;
    const types = Array.isArray(type) ? type : [type];
    const numeric = Number(value);
    const feature =
      !types.includes("string") && value !== "" && Number.isFinite(numeric)
        ? numeric
        : value;
    return [[name, feature] as const];
  });
  return { features: Object.fromEntries(entries), expectedLabel };
}
