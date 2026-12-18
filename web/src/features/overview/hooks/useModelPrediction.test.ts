import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { ModelProject } from "@/features/projects/types";
import { predictWithModelProject } from "@/features/overview/api/predictionApi";
import { useModelPrediction } from "./useModelPrediction";

const properties = {
  time_in_hospital: { type: "number" },
  age: { type: "string" },
  admission_source_id: { type: "string" },
  medical_specialty: { type: "string" },
  primary_diagnosis: { type: "string" },
  A1Cresult: { type: "string" },
};
const schema = {
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
};
const header = [...schema.required, "probability"].join(",");
const row = "6,Over 60 years,Referral,Other,Musculoskeletal,Missing,0.06";
const smoke = [header, ...Array<string>(20).fill(row)].join("\n");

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

it("calculates accuracy only from successful predictions with non-blank labels", async () => {
  predict.mockImplementationOnce(() => Promise.reject(new Error("HTTP 400")));
  const csv = [
    `${header},label`,
    `${row},yes`, // Failed request.
    `${row},YES`, // Correct.
    `${row},no`, // Mismatch.
    `${row},"   "`, // Missing label.
  ].join("\n");
  const { result } = renderHook(() => useModelPrediction(model));

  await act(() => result.current.handleFileChange(csvFile(csv)));
  await act(() => result.current.runTesting());

  expect(result.current.accuracy).toBe(50);
  expect(result.current.compared).toBe(2);
  expect(result.current.summary).toMatchObject({
    total: 4,
    success: 3,
    failed: 1,
    correct: 1,
    mismatch: 1,
  });
  expect(predict).toHaveBeenCalledTimes(4);
  expect(predict.mock.calls.every(([, input]) => !("label" in input))).toBe(true);
});

it("leaves accuracy unavailable if every labeled request fails", async () => {
  predict.mockRejectedValueOnce(new Error("HTTP 503"));
  const { result } = renderHook(() => useModelPrediction(model));

  await act(() =>
    result.current.handleFileChange(csvFile(`${header},label\n${row},yes`)),
  );
  await act(() => result.current.runTesting());

  expect(result.current.accuracy).toBeNull();
  expect(result.current.compared).toBe(0);
  expect(result.current.summary.failed).toBe(1);
});
