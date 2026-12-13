import { useSavePreview } from "@/features/projects/hooks/usePreviewActions";

import { CodeDataFields } from "@/features/projects/components/CodeDataFields";
import { ModelArtifactFields } from "@/features/projects/components/ModelArtifactFields";
import { ModelMetadataFields } from "@/features/projects/components/ModelMetadataFields";
import { usePreview } from "@/features/projects/hooks/usePreview";

import type { ModelBuildFormValues } from "@/features/projects/previewTypes";
import { getApiErrorMessage } from "@/shared/api/errors";
import { Button } from "@/shared/components/ui/Button";
import { Callout } from "@/shared/components/feedback/Callout";
import { Card } from "@/shared/components/ui/Card";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { Divider } from "@/shared/components/ui/Divider";
import { Loading } from "@/shared/components/feedback/Loading";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { toast } from "@/shared/lib/toastStore";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useBlocker, useNavigate, useParams } from "react-router-dom";

const emptyForm: ModelBuildFormValues = {
  name: "",
  description: "",
  access_mode: "private",
  flavor: "sklearn",
  artifact_format: "raw",
  requirements_text: "",
  source_artifact: null,
  source_code_file: null,
  reference_data_file: null,
};

export default function NewModelProjectPage() {
  const { modelId } = useParams();
  const { t } = useTranslation("projects");
  const navigate = useNavigate();
  const preview = usePreview(modelId);
  const [form, setForm] = useState(emptyForm);
  const [dirty, setDirty] = useState(false);
  const [removedAssetKinds, setRemovedAssetKinds] = useState<Set<string>>(
    new Set(),
  );
  const [uploadProgress, setUploadProgress] = useState(0);
  const [isIndeterminate, setIsIndeterminate] = useState(false);
  const [uploadStatusText, setUploadStatusText] = useState("");
  const allowExit = useRef(false);
  const initialized = useRef(false);

  const getFileKindLabel = (kind: string, filename?: string) => {
    let baseLabel = t("workflow.uploadingFile");
    if (kind === "source_artifact") {
      baseLabel = t("workflow.uploadingArtifact");
    } else if (kind === "source_code") {
      baseLabel = t("workflow.uploadingCode");
    } else if (kind === "reference_data") {
      baseLabel = t("workflow.uploadingData");
    }
    return filename ? `${baseLabel} (${filename})` : baseLabel;
  };

  const existingArtifact = preview.data?.assets.find(
    (asset) =>
      asset.kind === "source_artifact" &&
      !removedAssetKinds.has("source_artifact"),
  );
  const existingSourceCode = preview.data?.assets.find(
    (asset) =>
      asset.kind === "source_code" && !removedAssetKinds.has("source_code"),
  );
  const existingReferenceData = preview.data?.assets.find(
    (asset) =>
      asset.kind === "reference_data" &&
      !removedAssetKinds.has("reference_data"),
  );

  const filteredExistingAssets = useMemo(() => {
    const map: Record<string, string> = {};
    if (preview.data?.assets) {
      for (const asset of preview.data.assets) {
        if (!removedAssetKinds.has(asset.kind)) {
          map[asset.kind] = asset.name;
        }
      }
    }
    return map;
  }, [preview.data, removedAssetKinds]);

  const hasArtifact = Boolean(form.source_artifact || existingArtifact);
  const hasTransformer = Boolean(
    form.transformer_file || filteredExistingAssets.transformer,
  );
  const hasInputSchema = Boolean(
    form.input_schema_file || filteredExistingAssets.input_schema,
  );
  const missingTransformerSchema =
    form.artifact_format === "raw" && hasTransformer && !hasInputSchema;

  useEffect(() => {
    if (!preview.data || initialized.current) return;
    const data = preview.data;
    initialized.current = true;
    setForm((current) => ({
      ...current,
      flavor: data.flavor || "sklearn",
      artifact_format: data.artifact_format,
      requirements_text: data.requirements_text,
    }));
  }, [preview.data]);
  const blocker = useBlocker(() => dirty && !allowExit.current);
  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (dirty && !allowExit.current) event.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);
  const setField = (key: string, value: unknown) => {
    setForm((current) => ({ ...current, [key]: value }));
    setDirty(true);
    if (value) {
      const assetKind =
        key === "source_artifact"
          ? "source_artifact"
          : key === "source_code_file"
            ? "source_code"
            : key === "reference_data_file"
              ? "reference_data"
              : key.endsWith("_file")
                ? key.replace(/_file$/, "")
                : null;
      if (assetKind) {
        setRemovedAssetKinds((prev) => {
          if (!prev.has(assetKind)) return prev;
          const next = new Set(prev);
          next.delete(assetKind);
          return next;
        });
      }
    }
  };

  const handleRemoveSourceCode = () => {
    setField("source_code_file", null);
    setRemovedAssetKinds((prev) => {
      const next = new Set(prev);
      next.add("source_code");
      return next;
    });
  };

  const handleRemoveReferenceData = () => {
    setField("reference_data_file", null);
    setRemovedAssetKinds((prev) => {
      const next = new Set(prev);
      next.add("reference_data");
      return next;
    });
  };

  const handleRemoveArtifact = () => {
    setField("source_artifact", null);
    setRemovedAssetKinds((prev) => {
      const next = new Set(prev);
      next.add("source_artifact");
      return next;
    });
  };

  const handleRemoveAsset = (kind: string) => {
    const formKey = `${kind}_file` as keyof ModelBuildFormValues;
    if (formKey in form) {
      setField(formKey, null);
    }
    setRemovedAssetKinds((prev) => {
      const next = new Set(prev);
      next.add(kind);
      return next;
    });
  };

  const save = useSavePreview(
    form,
    modelId && preview.data
      ? {
          id: modelId,
          revision: preview.data.revision,
          removedKinds: Array.from(removedAssetKinds),
        }
      : undefined,
    {
      onStart: (first) => {
        setIsIndeterminate(!first);
        if (first) {
          setUploadProgress(0);
          setUploadStatusText(getFileKindLabel(first.kind, first.file.name));
        } else setUploadStatusText(t("workflow.validatingAndSaving"));
      },
      onProgress: (percent, kind, filename) => {
        setUploadProgress(percent);
        setUploadStatusText(
          percent >= 99
            ? t("workflow.validatingAndSaving")
            : getFileKindLabel(kind, filename),
        );
      },
      onComplete: () => {
        setUploadProgress(100);
        setUploadStatusText(t("workflow.validatingAndSaving"));
      },
    },
    {
      onSaved: () => {
        allowExit.current = true;
        setDirty(false);
      },
      afterRefresh: (id) => {
        toast.success(
          t(modelId ? "messages.updateSuccess" : "messages.createSuccess"),
        );
        navigate("/dashboard/projects/" + id + "/overview");
      },
    },
  );
  return (
    <div className="space-y-6">
      <PageHeader
        title={t(modelId ? "workflow.editPreview" : "workflow.newProject")}
        back
      />
      <form
        className="space-y-6"
        onSubmit={(event) => {
          event.preventDefault();
          if (modelId && !preview.data) return;
          if (missingTransformerSchema) {
            toast.error(t("workflow.transformerSchemaRequired"));
            return;
          }
          save.mutate();
        }}
      >
        <Card padding="lg" className="space-y-8">
          {modelId ? (
            <Callout variant="info" title={t("workflow.editHint")} />
          ) : (
            <>
              <ModelMetadataFields
                form={form}
                setField={(field, value) => setField(field, value)}
              />
              <Divider />
            </>
          )}
          <ModelArtifactFields
            form={form}
            setField={(field, value) => setField(field, value)}
            existingArtifactName={existingArtifact?.name}
            existingAssets={filteredExistingAssets}
            onRemoveArtifact={handleRemoveArtifact}
            onRemoveAsset={handleRemoveAsset}
          />
          <Divider />
          <CodeDataFields
            form={form}
            project={null}
            existingSourceCodeName={existingSourceCode?.name}
            existingReferenceDataName={existingReferenceData?.name}
            onRemoveSourceCode={handleRemoveSourceCode}
            onRemoveReferenceData={handleRemoveReferenceData}
            setField={(field, value) => setField(field, value)}
          />
          {(save.isError || preview.isError) && (
            <Callout
              variant="danger"
              description={getApiErrorMessage(
                save.error || preview.error,
                t("workflow.failed"),
              )}
            />
          )}
        </Card>

        {save.isPending && (
          <Card padding="sm" className="shadow-control">
            <Loading
              variant="progress"
              size="md"
              value={uploadProgress}
              max={100}
              indeterminate={isIndeterminate}
              showPercent={!isIndeterminate}
              text={uploadStatusText}
              description={
                isIndeterminate ? undefined : t("workflow.uploadWaitHint")
              }
            />
          </Card>
        )}

        <div className="grid grid-cols-2 gap-4">
          <Button
            type="button"
            variant="secondary"
            fullWidth
            disabled={save.isPending}
            onClick={() => navigate(-1)}
          >
            {t("actions.cancel", { ns: "common" })}
          </Button>
          <Button
            type="submit"
            fullWidth
            loading={save.isPending}
            disabled={
              missingTransformerSchema ||
              (modelId
                ? !preview.data || !hasArtifact
                : !form.name.trim() || !form.source_artifact)
            }
          >
            {t("workflow.savePreview")}
          </Button>
        </div>
      </form>
      <ConfirmDialog
        open={blocker.state === "blocked"}
        title={t("fields.unsavedChanges", { ns: "common" })}
        description={t("workflow.leaveHint")}
        onConfirm={() => blocker.state === "blocked" && blocker.proceed()}
        onCancel={() => blocker.state === "blocked" && blocker.reset()}
      />
    </div>
  );
}
