import { Callout } from "@/shared/components/feedback/Callout";
import { Picker } from "@/shared/components/ui/Picker";
import { useTranslation } from "react-i18next";
import type { ModelProject } from "@/features/projects/types";
import type { ProjectMetadataForm } from "@/features/projects/previewTypes";
import { Input } from "@/shared/components/ui/Input";
import { Stack } from "@/shared/components/layout/Stack";
import { Title } from "@/shared/components/layout/Title";
import { TextArea } from "@/shared/components/ui/TextArea";

interface ModelMetadataFieldsProps {
  form: ProjectMetadataForm;
  project?: ModelProject | null;
  setField: <K extends keyof ProjectMetadataForm>(
    field: K,
    value: ProjectMetadataForm[K],
  ) => void;
}

export function ModelMetadataFields({
  form,
  setField,
}: ModelMetadataFieldsProps) {
  const { t } = useTranslation("projects");
  const { t: tCommon } = useTranslation("common");
  return (
    <Stack as="section" gap="group">
      <Title
        title={t("uploadFlow.metadata.title")}
        description={t("uploadFlow.metadata.description")}
      />
      <Input
        id="metadata-name"
        label={t("uploadFlow.metadata.name")}
        required
        value={form.name}
        onChange={(event) => setField("name", event.target.value)}
        placeholder={t("uploadFlow.metadata.namePlaceholder")}
      />
      <TextArea
        id="metadata-description"
        label={t("fields.description", { ns: "common" })}
        value={form.description}
        onChange={(value) => setField("description", value)}
        placeholder={t("uploadFlow.metadata.descriptionPlaceholder")}
      />
      <Picker
        title={t("fields.accessMode", { ns: "common" })}
        value={form.access_mode}
        onChange={(value) => setField("access_mode", value)}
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
      {form.access_mode === "public" && (
        <Callout
          variant="warning"
          title={t("publicEndpoint.title")}
          description={t("publicEndpoint.description")}
        />
      )}
    </Stack>
  );
}
