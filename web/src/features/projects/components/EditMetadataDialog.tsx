import { getApiErrorMessage } from "@/shared/api/errors";
import { BaseDialog } from "@/shared/components/dialogs/BaseDialog";
import { Button } from "@/shared/components/ui/Button";
import { Callout } from "@/shared/components/feedback/Callout";
import { Input } from "@/shared/components/ui/Input";
import { Picker } from "@/shared/components/ui/Picker";
import { TextArea } from "@/shared/components/ui/TextArea";
import { useState } from "react";
import { useTranslation } from "react-i18next";

export interface EditMetadataDialogProps {
  open: boolean;
  onClose: () => void;
  project: {
    name: string;
    description: string;
    access_mode: "private" | "public";
  };
  onSave: (payload: {
    name: string;
    description: string;
    access_mode: "private" | "public";
  }) => Promise<unknown> | void;
  loading?: boolean;
  error?: unknown;
}

interface EditMetadataDialogContentProps {
  onClose: () => void;
  project: EditMetadataDialogProps["project"];
  onSave: EditMetadataDialogProps["onSave"];
  loading?: boolean;
  error?: unknown;
}

function EditMetadataDialogContent({
  onClose,
  project,
  onSave,
  loading = false,
  error,
}: EditMetadataDialogContentProps) {
  const { t } = useTranslation("projects");
  const { t: tCommon } = useTranslation("common");

  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description);
  const [accessMode, setAccessMode] = useState<"private" | "public">(
    project.access_mode,
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onSave({
      name: name.trim(),
      description: description.trim(),
      access_mode: accessMode,
    });
  };

  return (
    <BaseDialog
      title={t("workflow.editProjectInfo")}
      onClose={onClose}
      footer={
        <>
          <Button
            type="button"
            variant="secondary"
            onClick={onClose}
            disabled={loading}
          >
            {tCommon("actions.cancel")}
          </Button>
          <Button
            type="submit"
            form="edit-metadata-form"
            loading={loading}
            disabled={!name.trim() || loading}
          >
            {tCommon("actions.save")}
          </Button>
        </>
      }
    >
      <form id="edit-metadata-form" onSubmit={handleSubmit} className="flex flex-col gap-section">
        {error ? (
          <Callout
            variant="danger"
            description={getApiErrorMessage(error, t("workflow.failed"))}
          />
        ) : null}
        <Input
          id="project-name"
          label={t("workflow.name")}
          value={name}
          onChange={(event) => setName(event.target.value)}
          disabled={loading}
          required
        />
        <TextArea
          id="project-description"
          label={t("fields.description", { ns: "common" })}
          value={description}
          onChange={setDescription}
          disabled={loading}
        />
        <Picker
          title={t("fields.accessMode", { ns: "common" })}
          value={accessMode}
          onChange={(val) => setAccessMode(val)}
          options={[
            {
              value: "private",
              title: tCommon("access.privateTitle"),
              description: tCommon("access.privateDescription"),
            },
            {
              value: "public",
              title: tCommon("access.publicTitle"),
              description: tCommon("access.publicDescription"),
            },
          ]}
        />
      </form>
    </BaseDialog>
  );
}

export function EditMetadataDialog({
  open,
  onClose,
  project,
  onSave,
  loading,
  error,
}: EditMetadataDialogProps) {
  if (!open) return null;

  return (
    <EditMetadataDialogContent
      onClose={onClose}
      project={project}
      onSave={onSave}
      loading={loading}
      error={error}
    />
  );
}
