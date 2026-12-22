import { useState } from "react";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { BaseDialog } from "@/shared/components/dialogs/BaseDialog";
import { FileDropzone } from "@/shared/components/files/FileDropzone";
import { Button } from "@/shared/components/ui/Button";
import { TextArea } from "@/shared/components/ui/TextArea";
import { parsePolicy } from "@/features/ct/lib/policy";
import type { PolicyDocument } from "@/features/ct/workspaceTypes";

export function ImportPolicyDialog({
  onClose,
  onImport,
}: {
  onClose: () => void;
  onImport: (value: PolicyDocument) => void;
}) {
  const { t } = useCtFormatters();
  const [value, setValue] = useState("");
  const [fileName, setFileName] = useState<string>();
  const [error, setError] = useState(false);

  async function handleFile(file: File | null) {
    setError(false);
    if (!file) {
      setFileName(undefined);
      return;
    }
    setFileName(file.name);
    try {
      setValue(await file.text());
    } catch {
      setError(true);
    }
  }

  function submit() {
    const doc = parsePolicy(value);
    if (
      doc?.schema_version !== 1 ||
      doc.kind !== "ct.policy" ||
      doc.template !== "b4"
    ) {
      setError(true);
      return;
    }
    onImport(doc);
    onClose();
  }

  return (
    <BaseDialog
      title={t("self.import")}
      onClose={onClose}
      modal={false}
      className="w-[min(94vw,42rem)]"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("self.cancel")}
          </Button>
          <Button disabled={!value.trim()} onClick={submit}>
            {t("self.mapImport")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-section">
        <FileDropzone
          accept=".json,application/json"
          title={fileName ?? t("self.import")}
          subtitle={t("ui.importJsonFileHint")}
          removeTitle={t("self.removeFile")}
          hasFile={!!fileName}
          onChange={(file) => void handleFile(file)}
        />
        <TextArea
          label={t("self.paste")}
          className="font-mono text-style-code-sm"
          rows={10}
          maxLength={262144}
          error={error ? t("self.parse") : undefined}
          value={value}
          onChange={(next) => {
            setValue(next);
            setError(false);
          }}
        />
      </div>
    </BaseDialog>
  );
}
