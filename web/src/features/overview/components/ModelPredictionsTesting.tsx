import { SinglePredictionTest } from "@/features/overview/components/SinglePredictionTest";
import { useModelPrediction } from "@/features/overview/hooks/useModelPrediction";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useBlocker } from "react-router-dom";
import Papa from "papaparse";
import {
  Check,
  Download,
  FileSpreadsheet,
  Pause,
  Percent,
  Play,
  SendHorizontal,
  Trash2,
  X,
} from "lucide-react";
import type { ModelProject } from "@/features/projects/types";

import { Button } from "@/shared/components/ui/Button";
import { Card, CardSummary } from "@/shared/components/ui/Card";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { Callout } from "@/shared/components/feedback/Callout";
import { DataViewer } from "@/shared/components/viewers/DataViewer";
import { FileDropzone } from "@/shared/components/files/FileDropzone";
import { SegmentedControl } from "@/shared/components/ui/SegmentedControl";
import { Title } from "@/shared/components/layout/Title";
import { TerminalViewer } from "@/shared/components/viewers/TerminalViewer";
import { formatNumber } from "@/shared/i18n/formatters";

export function ModelPredictionsTesting({ model }: { model: ModelProject }) {
  const { t, i18n } = useTranslation("overview");
  const [testMode, setTestMode] = useState<"batch" | "single">("batch");
  const {
    rows,
    csvText,
    fileName,
    fileError,
    readingFile,
    schemaLoading,
    schemaFailed,
    missingColumns,
    retrySchema,
    stringLogs,
    predictions,
    summary,
    accuracy,
    compared,
    running,
    testFinished,
    handleFileChange,
    handleRemoveFile,
    runTesting,
  } = useModelPrediction(model);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isDirty = rows.length > 0;

  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    return isDirty && currentLocation.pathname !== nextLocation.pathname;
  });

  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!isDirty) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty]);

  const handleDownloadCSV = () => {
    if (rows.length === 0 || predictions.length === 0) return;

    const headers = Object.keys(rows[0]);
    const newHeaders = [...headers, "Prediction"];

    const csvContent = Papa.unparse([
      newHeaders,
      ...rows.slice(0, predictions.length).map((row, index) => {
        const values = headers.map((h) => row[h]);
        values.push(predictions[index] || "");
        return values;
      }),
    ]);

    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", `tested_${fileName}`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="flex flex-col gap-section">
      <div className="flex justify-start">
        <SegmentedControl
          value={testMode}
          onChange={(next) => setTestMode(next)}
          options={[
            { value: "batch", label: t("testingPage.modeBatch") },
            { value: "single", label: t("testingPage.modeSingle") },
          ]}
        />
      </div>
      {testMode === "single" ? (
        <SinglePredictionTest model={model} />
      ) : (
        <>
          <ConfirmDialog
            open={blocker.state === "blocked"}
            title={t("testingPage.leaveTitle")}
            description={t("testingPage.leaveDescription")}
            tone="danger"
            confirmText={t("testingPage.leaveConfirm")}
            onConfirm={() => {
              blocker.proceed?.();
            }}
            onCancel={() => {
              blocker.reset?.();
            }}
          />
          <Card as="section" padding="lg" className="flex flex-col gap-page">
        <Title
          title={t("testingPage.title")}
          subtitle={t("testingPage.description", {
            model: model.name || t("testingPage.selectedModelFallback"),
          })}
          action={
            rows.length > 0 ? (
              <div className="flex gap-3">
                <Button
                  size="md"
                  variant="danger"
                  icon={<Trash2 className="h-4 w-4" />}
                  disabled={running || readingFile}
                  onClick={handleRemoveFile}
                >
                  {t("testingPage.remove")}
                </Button>
                <Button
                  size="md"
                  variant="secondary"
                  icon={<FileSpreadsheet className="h-4 w-4" />}
                  disabled={running || readingFile}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {t("testingPage.uploadCsv")}
                </Button>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  className="hidden"
                  ref={fileInputRef}
                  onChange={(event) => {
                    void handleFileChange(event.target.files?.[0]);
                    event.target.value = "";
                  }}
                />
              </div>
            ) : undefined
          }
        />

        {fileError && <Callout variant="danger" description={fileError} />}
        {rows.length === 0 ? (
          <div className="flex-1 flex flex-col [&>label]:flex-1">
            <FileDropzone
              key={fileError}
              accept=".csv,text/csv"
              title={t("testingPage.dropzoneTitle")}
              subtitle={t("testingPage.dropzoneSubtitle")}
              hasFile={false}
              disabled={readingFile}
              onChange={(file) => void handleFileChange(file || undefined)}
            />
          </div>
        ) : (
          <div className="flex flex-col gap-page">
            <div>
              <p className="mb-4 text-style-body-strong text-color-foreground">
                {t("testingPage.rowsLoaded", { fileName, count: rows.length })}
              </p>
              <div className="overflow-hidden rounded-surface border border-border h-125">
                <DataViewer initialCsvText={csvText} readOnly={true} />
              </div>
            </div>

            <div className="flex flex-col gap-page border-t border-border pt-6">
              <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                <Title
                  title={t("testingPage.runTitle")}
                  subtitle={t("testingPage.runDescription", {
                    model: model.name || t("testingPage.selectedModelFallback"),
                  })}
                />
                <div className="flex gap-3">
                  <Button
                    size="md"
                    variant="secondary"
                    icon={<Download className="h-4 w-4" />}
                    disabled={running || predictions.length === 0}
                    onClick={handleDownloadCSV}
                  >
                    {t("testingPage.download")}
                  </Button>
                  <Button
                    size="md"
                    icon={
                      running ? (
                        <Pause className="h-4 w-4" />
                      ) : (
                        <Play className="h-4 w-4" />
                      )
                    }
                    variant={running ? "danger" : "primary"}
                    disabled={
                      !running &&
                      (schemaLoading ||
                        schemaFailed ||
                        missingColumns.length > 0)
                    }
                    onClick={runTesting}
                  >
                    {running ? t("testingPage.pause") : t("testingPage.run")}
                  </Button>
                </div>
              </div>

              {schemaLoading && (
                <p role="status">{t("testingPage.checkingSchema")}</p>
              )}
              {schemaFailed && (
                <Callout
                  variant="danger"
                  description={t("testingPage.schemaFailed")}
                  action={
                    <Button size="sm" onClick={() => void retrySchema()}>
                      {t("actions.retry", { ns: "common" })}
                    </Button>
                  }
                />
              )}
              {missingColumns.length > 0 && (
                <Callout
                  variant="danger"
                  description={t("testingPage.missingColumns", {
                    columns: missingColumns.join(", "),
                  })}
                />
              )}

              <div className="grid gap-3 md:grid-cols-4">
                <CardSummary
                  label={t("testingPage.processed")}
                  value={`${formatNumber(summary.success + summary.failed, i18n.language)}/${formatNumber(rows.length, i18n.language)}`}
                  helper={t("testingPage.processedHelper")}
                  tone={testFinished && rows.length > 0 ? "info" : "default"}
                  icon={<SendHorizontal className="h-4 w-4" />}
                />
                <CardSummary
                  label={t("testingPage.failed")}
                  value={formatNumber(summary.failed, i18n.language)}
                  tone={summary.failed ? "error" : "default"}
                  helper={t("testingPage.failedHelper")}
                  icon={<X className="h-4 w-4" />}
                />
                <CardSummary
                  label={t("testingPage.successful")}
                  value={formatNumber(summary.success, i18n.language)}
                  tone={summary.success > 0 ? "success" : "default"}
                  helper={t("testingPage.successfulHelper")}
                  icon={<Check className="h-4 w-4" />}
                />
                <CardSummary
                  label={t("testingPage.accuracy")}
                  value={accuracy === null ? "-" : `${accuracy}%`}
                  tone={
                    accuracy === null
                      ? "default"
                      : summary.mismatch > 0
                        ? "warning"
                        : "success"
                  }
                  helper={
                    compared
                      ? t("testingPage.correctHelper", {
                          correct: summary.correct,
                          total: compared,
                        })
                      : t("testingPage.noComparedPredictions")
                  }
                  icon={<Percent className="h-4 w-4" />}
                />
              </div>

              <div className="mt-6">
                <TerminalViewer
                  title={t("testingPage.consoleTitle")}
                  placeholder={t("testingPage.consolePlaceholder")}
                  logs={stringLogs}
                />
              </div>
            </div>
          </div>
        )}
      </Card>
        </>
      )}
    </div>
  );
}
