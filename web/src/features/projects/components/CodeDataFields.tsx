import { Stack } from "@/shared/components/layout/Stack";
import { Title } from "@/shared/components/layout/Title";
import { MAX_REFERENCE_DATA_BYTES } from "@/shared/api/s3Upload";
import { FileDropzone } from "@/shared/components/files/FileDropzone";
import { toast } from "@/shared/lib/toastStore";
import { useTranslation } from "react-i18next";
import type { CodeDataForm } from "@/features/projects/previewTypes";
import type { ModelProject } from "@/features/projects/types";

const MAX_SOURCE_CODE_BYTES = 5 * 1024 * 1024;

interface CodeDataFieldsProps {
  form: CodeDataForm;
  project?: ModelProject | null;
  existingSourceCodeName?: string;
  existingReferenceDataName?: string;
  onRemoveSourceCode?: () => void;
  onRemoveReferenceData?: () => void;
  readOnly?: boolean;
  setField: <K extends keyof CodeDataForm>(
    field: K,
    value: CodeDataForm[K],
  ) => void;
}

export function CodeDataFields({
  form,
  project,
  existingSourceCodeName,
  existingReferenceDataName,
  onRemoveSourceCode,
  onRemoveReferenceData,
  readOnly = false,
  setField,
}: CodeDataFieldsProps) {
  const { t } = useTranslation("projects");
  const { t: tCommon } = useTranslation("common");

  const hasSourceCode = Boolean(
    form.source_code_file ||
    existingSourceCodeName ||
    project?.source_code?.name,
  );
  const hasReferenceData = Boolean(
    form.reference_data_file ||
    existingReferenceDataName ||
    project?.reference_data?.name,
  );

  return (
    <Stack as="section" gap="group">
      <Title
        title={t("uploadFlow.metadata.sourcesTitle")}
        description={t("uploadFlow.metadata.sourcesDescription")}
      />
      <FileDropzone
        accept=".py"
        disabled={readOnly}
        title={
          form.source_code_file?.name ||
          existingSourceCodeName ||
          project?.source_code?.name ||
          t("uploadFlow.metadata.sourceCode")
        }
        subtitle={t("uploadFlow.metadata.sourceHint")}
        hasFile={hasSourceCode}
        onRemove={() => {
          if (onRemoveSourceCode) {
            onRemoveSourceCode();
          } else {
            setField("source_code_file", null);
          }
        }}
        onChange={(file) => {
          if (file) {
            if (!file.name.toLowerCase().endsWith(".py")) {
              toast.error(t("uploadFlow.metadata.sourceCodeFormatError"));
              return;
            }
            if (file.size > MAX_SOURCE_CODE_BYTES) {
              toast.error(t("uploadFlow.metadata.sourceCodeTooLarge"));
              return;
            }
          }
          setField("source_code_file", file);
        }}
      />
      <FileDropzone
        accept=".csv"
        disabled={readOnly}
        title={
          form.reference_data_file?.name ||
          existingReferenceDataName ||
          project?.reference_data?.name ||
          t("uploadFlow.metadata.referenceData")
        }
        subtitle={t("uploadFlow.metadata.referenceHint")}
        hasFile={hasReferenceData}
        onRemove={() => {
          if (onRemoveReferenceData) {
            onRemoveReferenceData();
          } else {
            setField("reference_data_file", null);
          }
        }}
        onChange={(file) => {
          if (file) {
            if (!file.name.toLowerCase().endsWith(".csv")) {
              toast.error(t("uploadFlow.metadata.referenceDataFormatError"));
              return;
            }
            if (file.size > MAX_REFERENCE_DATA_BYTES) {
              toast.error(tCommon("referenceData.sizeErrorRef"));
              return;
            }
          }
          setField("reference_data_file", file);
        }}
      />
    </Stack>
  );
}

export default CodeDataFields;
