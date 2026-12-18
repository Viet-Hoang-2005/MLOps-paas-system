import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { ModelProject } from "@/features/projects/types";
import { predictWithModelProject } from "@/features/overview/api/predictionApi";
import { useModelPrediction } from "./useModelPrediction";

const demo = resolve(
  import.meta.dirname,
  "../../../../../demo/diabetes-logreg",
);
const schema = JSON.parse(
  readFileSync(
    resolve(demo, "01-champion-artifacts/input_schema.json"),
    "utf8",
  ),
);
const smoke = readFileSync(resolve(demo, "04-smoke-test/smoke.csv"), "utf8");

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/features/projects/hooks/useProjectAssets", () => ({
  useRunningAttributes: () => ({ data: { input_schema: { schema } } }),
}));
vi.mock("@/features/overview/api/predictionApi", () => ({
  predictWithModelProject: vi.fn(),
}));

const endpoint = "https://example.test/model-versions/v1/predict";
const model = {
  id: "project",
  active_endpoint: { version_id: "v1", url: endpoint },
} as ModelProject;
const predict = vi.mocked(predictWithModelProject);
const csvFile = (text: string) =>
  Object.assign(new File([text], "smoke.csv"), {
    text: () => Promise.resolve(text),
  });

beforeEach(() => {
  predict.mockReset().mockResolvedValue({
    success: true,
    prediction: "yes",
    confidence: null,
    tenant_id: "tenant",
    model_version_id: "v1",
  });
});

it.each([",", ";"])(
  "sends all 20 smoke rows with delimiter %s",
  async (delimiter) => {
    const { result } = renderHook(() => useModelPrediction(model));
    await act(() =>
      result.current.handleFileChange(
        csvFile(smoke.replaceAll(",", delimiter)),
      ),
    );
    await act(() => result.current.runTesting());

    expect(predict).toHaveBeenCalledTimes(20);
    const [url, features] = predict.mock.calls[0];
    expect(url).toBe(endpoint);
    expect(Object.keys(features).sort()).toEqual([...schema.required].sort());
    expect(features).toMatchObject({
      A1Cresult: "Missing",
      age: "Over 60 years",
      time_in_hospital: 6,
    });
  },
);

it("preserves quoted commas and line breaks in feature values", async () => {
  const { result } = renderHook(() => useModelPrediction(model));
  const csv = smoke.replace(
    "Referral,Other,Musculoskeletal",
    'Referral,"Other,\nSpecialty",Musculoskeletal',
  );
  await act(() => result.current.handleFileChange(csvFile(csv)));
  await act(() => result.current.runTesting());

  expect(predict).toHaveBeenCalledTimes(20);
  expect(predict.mock.calls[0][1].medical_specialty).toBe("Other,\nSpecialty");
});

it("reports missing feature names before sending any request", async () => {
  const { result } = renderHook(() => useModelPrediction(model));
  await act(() =>
    result.current.handleFileChange(
      csvFile(smoke.replace(",A1Cresult,", ",unexpected,")),
    ),
  );
  expect(result.current.missingColumns).toEqual(["A1Cresult"]);
  await act(() => result.current.runTesting());
  expect(predict).not.toHaveBeenCalled();
});

it("rejects inconsistent row widths", async () => {
  const { result } = renderHook(() => useModelPrediction(model));
  await act(() =>
    result.current.handleFileChange(csvFile("age,gender\nAdult")),
  );
  expect(result.current.rows).toHaveLength(0);
  expect(result.current.fileError).toBe("testingPage.invalidCsv");
  expect(predict).not.toHaveBeenCalled();
});
