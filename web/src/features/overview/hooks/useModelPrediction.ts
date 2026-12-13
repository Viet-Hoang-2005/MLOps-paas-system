import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ModelProject } from "@/features/projects/types";
import { predictWithModelProject } from "@/features/overview/api/predictionApi";
import { getApiErrorMessage } from "@/shared/api/errors";
import { toast } from "@/shared/lib/toastStore";
const TARGET_COLUMN_NAMES = new Set([
  "label",
  "target",
  "y",
  "class",
  "output",
  "result",
  "category",
]);

type TestSummary = {
  total: number;
  success: number;
  failed: number;
  withExpected: number;
  correct: number;
  mismatch: number;
};

type TestLogEntry = {
  id: string;
  time: string;
  level: "info" | "success" | "warning" | "error";
  message: string;
  detail?: string;
};

type PredictionErrorPayload = {
  error?: string;
  message?: string;
  hint?: string;
  received_features?: string[];
  detail?: PredictionErrorPayload | string;
};

const isTargetColumn = (name: string) =>
  TARGET_COLUMN_NAMES.has(name.toLowerCase());

const parseCSV = (text: string) => {
  const lines = text.trim().split(/\r?\n/).filter(Boolean);
  const headers =
    lines[0]?.split(",").map((header) => header.trim().replace(/^"|"$/g, "")) ??
    [];
  return lines.slice(1).map((line) => {
    const values = line
      .split(",")
      .map((value) => value.trim().replace(/^"|"$/g, ""));
    return headers.reduce<Record<string, unknown>>((record, header, index) => {
      const rawValue = values[index] ?? "";
      const numericValue = Number(rawValue);
      record[header] =
        rawValue !== "" && Number.isFinite(numericValue)
          ? numericValue
          : rawValue;
      return record;
    }, {});
  });
};

const splitRow = (row: Record<string, unknown>) => {
  const features: Record<string, unknown> = {};
  let expectedLabel: string | undefined;

  for (const [key, value] of Object.entries(row)) {
    if (isTargetColumn(key)) {
      if (expectedLabel === undefined) expectedLabel = String(value);
      continue;
    }
    features[key] = value;
  }

  return { features, expectedLabel };
};

const makeLog = (
  level: TestLogEntry["level"],
  message: string,
  detail?: string,
): TestLogEntry => ({
  id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
  time: new Date().toLocaleTimeString(),
  level,
  message,
  detail,
});

const formatPrediction = (value: unknown) => {
  if (value === null || value === undefined) return "-";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
};

const extractPredictionError = (
  error: unknown,
  copy: {
    fallback: string;
    hint: (value: string) => string;
    received: (value: string) => string;
  },
) => {
  const response = (
    error as { response?: { status?: number; data?: PredictionErrorPayload } }
  )?.response;
  const rawPayload = response?.data;
  const payload =
    typeof rawPayload?.detail === "object" ? rawPayload.detail : rawPayload;
  const message =
    payload?.message ||
    payload?.error ||
    getApiErrorMessage(error, copy.fallback);
  const hint = payload?.hint ? copy.hint(payload.hint) : "";
  const received = payload?.received_features?.length
    ? copy.received(payload.received_features.join(", "))
    : "";

  return {
    status: response?.status,
    title: payload?.error || getApiErrorMessage(error, copy.fallback),
    detail: [message, received, hint].filter(Boolean).join("\n"),
  };
};

export function useModelPrediction(model: ModelProject) {
  const { t } = useTranslation("overview");
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  const [csvText, setCsvText] = useState("");
  const [fileName, setFileName] = useState("");
  const [logs, setLogs] = useState<TestLogEntry[]>([]);

  const stringLogs = useMemo(() => {
    return logs.map(
      (log) =>
        `[${log.time}] [${log.level.toUpperCase()}] ${log.message}${log.detail ? `\n${log.detail}` : ""}`,
    );
  }, [logs]);
  const [predictions, setPredictions] = useState<string[]>([]);
  const [summary, setSummary] = useState<TestSummary>({
    total: 0,
    success: 0,
    failed: 0,
    withExpected: 0,
    correct: 0,
    mismatch: 0,
  });
  const [running, setRunning] = useState(false);
  const [testFinished, setTestFinished] = useState(false);
  const isRunningRef = useRef(false);
  const [currentRowIndex, setCurrentRowIndex] = useState(0);

  const pushLog = (entry: TestLogEntry) =>
    setLogs((current) => [...current, entry]);

  const handleFileChange = async (file?: File) => {
    if (!file) return;
    const text = await file.text();
    const parsedRows = parseCSV(text);
    const parsedTargetColumns = Object.keys(parsedRows[0] ?? {}).filter(
      isTargetColumn,
    );

    setCsvText(text);
    setRows(parsedRows);
    setFileName(file.name);
    setSummary({
      total: 0,
      success: 0,
      failed: 0,
      withExpected: 0,
      correct: 0,
      mismatch: 0,
    });
    setPredictions([]);
    setTestFinished(false);
    setCurrentRowIndex(0);
    setLogs([
      makeLog(
        "info",
        t("testingPage.loaded", {
          fileName: file.name,
          count: parsedRows.length,
        }),
      ),
      makeLog(
        parsedTargetColumns.length > 0 ? "warning" : "info",
        parsedTargetColumns.length > 0
          ? t("testingPage.targetsExcluded", {
              columns: parsedTargetColumns.join(", "),
            })
          : t("testingPage.noTargetColumns"),
      ),
    ]);
  };

  const handleRemoveFile = () => {
    setRows([]);
    setFileName("");
    setCsvText("");
    setLogs([]);
    setPredictions([]);
    setTestFinished(false);
    setCurrentRowIndex(0);
  };

  const runTesting = async () => {
    if (!model) {
      toast.warning(t("testingPage.modelRequired"));
      return;
    }
    if (!rows.length) {
      toast.warning(t("testingPage.csvRequired"));
      return;
    }
    const endpointUrl = model.endpoint_url || model.active_endpoint?.url;
    if (!endpointUrl) {
      toast.error(t("testingPage.endpointRequired"));
      return;
    }

    if (running) {
      isRunningRef.current = false;
      setRunning(false);
      pushLog(makeLog("info", t("testingPage.paused")));
      return;
    }

    setRunning(true);
    isRunningRef.current = true;

    const isStartingFresh = currentRowIndex === 0 || testFinished;

    let currentSummary: TestSummary;
    let currentPredictions: string[];

    if (isStartingFresh) {
      setCurrentRowIndex(0);
      setTestFinished(false);
      setPredictions([]);
      setSummary({
        total: 0,
        success: 0,
        failed: 0,
        withExpected: 0,
        correct: 0,
        mismatch: 0,
      });
      setLogs([
        makeLog(
          "info",
          t("testingPage.selectedModel", {
            name: model.name,
            version:
              model.version || model.active_endpoint?.version_number || "v1",
          }),
        ),
        makeLog(
          "info",
          t("testingPage.endpointLog", {
            endpoint: endpointUrl,
          }),
        ),
        makeLog("info", t("testingPage.running", { count: rows.length })),
      ]);

      currentSummary = {
        total: 0,
        success: 0,
        failed: 0,
        withExpected: 0,
        correct: 0,
        mismatch: 0,
      };
      currentPredictions = [];
    } else {
      pushLog(
        makeLog(
          "info",
          t("testingPage.resuming", { row: currentRowIndex + 1 }),
        ),
      );
      currentSummary = { ...summary };
      currentPredictions = [...predictions];
    }

    let i = isStartingFresh ? 0 : currentRowIndex;

    for (; i < rows.length; i++) {
      if (!isRunningRef.current) break;

      const row = rows[i];
      const { features, expectedLabel } = splitRow(row);
      const rowNumber = i + 1;

      currentSummary.total += 1;
      if (expectedLabel !== undefined) currentSummary.withExpected += 1;

      try {
        const response = await predictWithModelProject(endpointUrl, features);
        const prediction = formatPrediction(response.prediction);
        const confidence =
          response.confidence == null
            ? ""
            : ` | ${t("testingPage.confidence", { confidence: response.confidence })}`;
        const isCorrect =
          expectedLabel !== undefined &&
          prediction.toLowerCase() === expectedLabel.toLowerCase();

        currentSummary.success += 1;
        if (expectedLabel !== undefined) {
          if (isCorrect) currentSummary.correct += 1;
          else currentSummary.mismatch += 1;
        }

        currentPredictions.push(prediction);

        pushLog(
          makeLog(
            expectedLabel === undefined || isCorrect ? "success" : "warning",
            t("testingPage.rowResult", {
              row: rowNumber,
              prediction,
              expected:
                expectedLabel !== undefined
                  ? t("testingPage.expected", { expected: expectedLabel })
                  : "",
              confidence,
            }),
            expectedLabel !== undefined
              ? isCorrect
                ? t("testingPage.resultCorrect")
                : t("testingPage.resultMismatch")
              : undefined,
          ),
        );
      } catch (error) {
        const parsedError = extractPredictionError(error, {
          fallback: t("testingPage.predictionFailed"),
          hint: (value) => t("testingPage.hint", { hint: value }),
          received: (value) =>
            t("testingPage.receivedFeatures", { features: value }),
        });
        currentSummary.failed += 1;
        currentPredictions.push("ERROR");
        pushLog(
          makeLog(
            "error",
            t("testingPage.requestFailed", {
              row: rowNumber,
              status: parsedError.status
                ? t("testingPage.httpStatus", { status: parsedError.status })
                : "",
              error: parsedError.title,
            }),
            parsedError.detail,
          ),
        );
      }

      setSummary({ ...currentSummary });
      setPredictions([...currentPredictions]);
      setCurrentRowIndex(i + 1);
    }

    if (isRunningRef.current) {
      pushLog(
        makeLog(
          currentSummary.failed > 0 ? "warning" : "success",
          t("testingPage.finished", {
            success: currentSummary.success,
            total: currentSummary.total,
            failed: currentSummary.failed,
          }),
          currentSummary.withExpected > 0
            ? t("testingPage.comparison", {
                correct: currentSummary.correct,
                total: currentSummary.withExpected,
                mismatch: currentSummary.mismatch,
              })
            : undefined,
        ),
      );
      setRunning(false);
      isRunningRef.current = false;
      setTestFinished(true);
      setCurrentRowIndex(0);
    }
  };

  return {
    rows,
    csvText,
    fileName,
    stringLogs,
    predictions,
    summary,
    running,
    testFinished,
    handleFileChange,
    handleRemoveFile,
    runTesting,
  };
}
