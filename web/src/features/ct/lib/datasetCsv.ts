import Papa from "papaparse";
import { splitPurposes, type DatasetDocument } from "@/features/ct/workspaceTypes";
import type { VersionSchema } from "@/features/ct/api/ctWorkspaceApi";

export const maxDatasetBytes = 512 * 1024 ** 2;

export function previewCsv(file: File): Promise<{
  headers: string[];
  rows: string[][];
  delimiter: DatasetDocument["format"]["delimiter"];
}> {
  return new Promise((resolve, reject) => {
    Papa.parse<string[]>(file, {
      preview: 6,
      delimitersToGuess: [",", ";", "\t", "|"],
      error: reject,
      complete: ({ data: [headers = [], ...rows], meta }) =>
        resolve({
          headers,
          rows,
          delimiter: meta.delimiter as DatasetDocument["format"]["delimiter"],
        }),
    });
  });
}

export function featureColumns(
  schema?: VersionSchema,
): DatasetDocument["columns"]["features"] {
  const properties = schema?.properties ?? {};
  const order = schema?.["x-feature-order"] ?? Object.keys(properties);
  const numeric = order.filter((name) => {
    const kinds = [properties[name]?.type].flat();
    return kinds.includes("number") || kinds.includes("integer");
  });
  return {
    order,
    numeric,
    categorical: order.filter((name) => !numeric.includes(name)),
  };
}

export const defaultSplitPercents: Record<(typeof splitPurposes)[number], number> = {
  initial_train: 40,
  validation: 10,
  calibration: 10,
  reference: 10,
  historical_holdout: 10,
  replay: 20,
};

export function buildHashSplits(
  seed: number,
  percents: Record<(typeof splitPurposes)[number], number> = defaultSplitPercents,
): DatasetDocument["splits"] {
  let cursor = 0;
  return splitPurposes
    .filter((purpose) => (percents[purpose] ?? 0) > 0)
    .map((purpose) => {
      const start = cursor;
      cursor += percents[purpose];
      return {
        purpose,
        rule: {
          type: "all",
          hash_split: {
            seed,
            key: "sample_id",
            percent_from: start,
            percent_to: cursor,
          },
        },
      };
    });
}

export const datasetSplits: DatasetDocument["splits"] = buildHashSplits(1701);
