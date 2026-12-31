import { ApiKeyDialog } from "@/features/api-keys/components/ApiKeyDialog";
import { useApiKeyForm } from "@/features/api-keys/hooks/useApiKeyForm";
import { useApiTokens } from "@/features/api-keys/hooks/useApiTokens";
import type { APIKeyRecord } from "@/features/api-keys/types";
import { useModelProjects } from "@/features/projects/hooks/useModelProjects";
import type { ModelProject } from "@/features/projects/types";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { Checkbox } from "@/shared/components/ui/Checkbox";
import { CodeBlock } from "@/shared/components/viewers/CodeBlock";
import { Divider } from "@/shared/components/ui/Divider";
import { Input } from "@/shared/components/ui/Input";
import { ModelStatusBadge } from "@/shared/components/ui/ModelStatusBadge";
import { routes } from "@/app/router/paths";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageStack } from "@/shared/components/layout/PageStack";
import { Stack } from "@/shared/components/layout/Stack";
import { Table } from "@/shared/components/data-display/Table";
import { TextArea } from "@/shared/components/ui/TextArea";
import { Title } from "@/shared/components/layout/Title";
import { toast } from "@/shared/lib/toastStore";
import type { ColumnDef } from "@tanstack/react-table";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";

export default function ApiKeyPage() {
  const { t } = useTranslation("apiKeys");
  const { t: tCommon } = useTranslation("common");
  const { keyId } = useParams<{ keyId?: string }>();
  const navigate = useNavigate();
  const { apiKeys } = useApiTokens();

  const editingKey = useMemo<APIKeyRecord | null>(() => {
    if (!keyId) return null;
    return apiKeys.find((key: APIKeyRecord) => key.id === keyId) || null;
  }, [keyId, apiKeys]);

  const {
    apiKeyName,
    setApiKeyName,
    apiKeyDescription,
    setApiKeyDescription,
    setApiKeyScope,
    apiKeyModels,
    setApiKeyModels,
    createdApiKey,
    setCreatedApiKey,
    handleSaveAPIKey,
    saving,
  } = useApiKeyForm(editingKey);

  const { data: modelsData } = useModelProjects();

  const handleCopyCreatedKey = async () => {
    if (!createdApiKey?.api_key) return;
    try {
      await navigator.clipboard.writeText(createdApiKey.api_key);
      toast.success(t("copied"));
    } catch {
      toast.warning(t("copyFailed"));
    }
  };

  const handleDone = () => {
    setCreatedApiKey(null);
    navigate("/dashboard/api-keys");
  };

  const privateModels = useMemo(() => {
    const models = modelsData?.models || [];
    return models.filter((m) => m.access_mode === "private");
  }, [modelsData?.models]);

  const columns: ColumnDef<ModelProject>[] = [
    {
      id: "selected",
      header: t("use"),
      enableSorting: false,
      cell: ({ row }) => (
        <Checkbox
          aria-label={t("allowModel", { name: row.original.name })}
          checked={apiKeyModels.includes(row.original.id)}
          onCheckedChange={(checked) => {
            const nextIds = checked
              ? [...apiKeyModels, row.original.id]
              : apiKeyModels.filter((id) => id !== row.original.id);
            setApiKeyModels(nextIds);
            setApiKeyScope("specific");
          }}
        />
      ),
    },
    {
      accessorKey: "name",
      header: tCommon("fields.name"),
      cell: ({ row }) => (
        <span className="font-semibold text-color-foreground">
          {row.original.name}
        </span>
      ),
    },
    {
      accessorKey: "flavor",
      header: tCommon("fields.flavor"),
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-color-foreground">
          {row.original.flavor || "—"}
        </span>
      ),
    },
    {
      accessorKey: "access_mode",
      header: tCommon("fields.accessMode"),
      cell: ({ row }) => (
        <Badge variant="neutral">
          {row.original.access_mode === "private"
            ? tCommon("fields.private")
            : tCommon("fields.public")}
        </Badge>
      ),
    },
    {
      accessorKey: "lifecycle_status",
      header: t("modelStatus"),
      cell: ({ row }) => (
        <ModelStatusBadge
          deletionState={row.original.deletion_state}
          lifecycleStatus={row.original.lifecycle_status}
          fallbackStatus="registered"
        />
      ),
    },
    {
      accessorKey: "description",
      header: tCommon("fields.description"),
      cell: ({ row }) => (
        <span className="text-color-muted-foreground">
          {row.original.description || t("noDescription")}
        </span>
      ),
    },
  ];

  return (
    <PageStack className="w-full">
      <PageHeader
        title={keyId ? t("editTitle") : t("createTitle")}
        description={t("formDescription")}
        breadcrumbs={[
          { label: t("navigation.apiKeys", { ns: "common" }), to: routes.apiKeys },
          { label: keyId ? t("editTitle") : t("createTitle") },
        ]}
        back
      />

      <div className="flex flex-col gap-page">
        <Card padding="lg" className="flex flex-col gap-relaxed">
          <Stack as="section" gap="group">
            <Title
              title={t("metadataTitle")}
              description={t("metadataDescription")}
            />
            <Input
              id="input-api-key-name"
              label={t("keyName")}
              required
              placeholder={t("namePlaceholder")}
              value={apiKeyName}
              onChange={(event) => setApiKeyName(event.target.value)}
            />
            <TextArea
              id="input-api-key-description"
              label={tCommon("fields.description")}
              placeholder={t("descriptionPlaceholder")}
              value={apiKeyDescription}
              onChange={(val) => setApiKeyDescription(val)}
            />
          </Stack>

          <Divider />

          <Stack as="section" gap="group">
            <Title
              title={t("scope")}
              description={t("scopeDescription")}
            />
            <Table
              columns={columns}
              data={privateModels}
              getRowId={(model) => model.id}
              pageSize={5}
              emptyMessage={t("noPrivateModels")}
            />
          </Stack>

          <Divider />

          <Stack as="section" gap="group">
            <Title
              title={t("python")}
              description={t("pythonDescription")}
            />
            <CodeBlock
              tone="terminal"
              copyValue={`import requests\n\nAPI_URL = "your_api_endpoint_url"\nAPI_KEY = "your_api_key_here"\n\nheaders = {\n    "X-API-Key": API_KEY,\n    "Content-Type": "application/json"\n}\n\npayload = {\n    "features": {\n        "Src Port": 443,\n        # Add other features...\n    }\n}\n\nresponse = requests.post(API_URL, json=payload, headers=headers)\nprint(response.json())`}
              copyToastMessage={t("codeCopied")}
              copyLabel={t("copyCode")}
              preClassName="max-h-none"
            >
              <span className="text-color-syntax-keyword">import</span>{" "}
              <span className="text-color-syntax-type">requests</span>
              {"\n\n"}
              <span className="text-color-syntax-property">API_URL</span> ={" "}
              <span className="text-color-syntax-string">
                "your_api_endpoint_url"
              </span>
              {"\n"}
              <span className="text-color-syntax-property">API_KEY</span> ={" "}
              <span className="text-color-syntax-string">
                "your_api_key_here"
              </span>
              {"\n\n"}
              <span className="text-color-syntax-variable">headers</span> ={" "}
              {"{\n"}
              {"    "}
              <span className="text-color-syntax-string">"X-API-Key"</span>:{" "}
              <span className="text-color-syntax-property">API_KEY</span>,
              {"\n"}
              {"    "}
              <span className="text-color-syntax-string">"Content-Type"</span>:{" "}
              <span className="text-color-syntax-string">
                "application/json"
              </span>
              {"\n"}
              {"}\n\n"}
              <span className="text-color-syntax-variable">payload</span> ={" "}
              {"{\n"}
              {"    "}
              <span className="text-color-syntax-string">"features"</span>:{" "}
              {"{\n"}
              {"        "}
              <span className="text-color-syntax-string">"Src Port"</span>:{" "}
              <span className="text-color-syntax-number">443</span>,{"\n"}
              {"        "}
              <span className="text-color-syntax-comment">
                # Add other features...
              </span>
              {"\n"}
              {"    }\n"}
              {"}\n\n"}
              <span className="text-color-syntax-variable">response</span> ={" "}
              <span className="text-color-syntax-variable">requests</span>.
              <span className="text-color-syntax-function">post</span>(
              <span className="text-color-syntax-property">API_URL</span>,{" "}
              <span className="text-color-syntax-variable">json</span>=
              <span className="text-color-syntax-variable">payload</span>,{" "}
              <span className="text-color-syntax-variable">headers</span>=
              <span className="text-color-syntax-variable">headers</span>)
              {"\n"}
              <span className="text-color-syntax-function">print</span>(
              <span className="text-color-syntax-variable">response</span>.
              <span className="text-color-syntax-function">json</span>())
            </CodeBlock>
          </Stack>
        </Card>

        <div className="grid grid-cols-2 gap-4">
          <Button
            type="button"
            variant="secondary"
            fullWidth
            disabled={saving}
            onClick={() => navigate("/dashboard/api-keys")}
          >
            {tCommon("actions.cancel")}
          </Button>
          <Button
            type="button"
            fullWidth
            loading={saving}
            onClick={handleSaveAPIKey}
          >
            {keyId ? t("save") : t("createTitle")}
          </Button>
        </div>
      </div>

      {createdApiKey && (
        <ApiKeyDialog
          title={t("createdTitle")}
          description={t("createdDescription")}
          apiKey={createdApiKey.api_key}
          onClose={handleDone}
          onCopy={handleCopyCreatedKey}
        />
      )}
    </PageStack>
  );
}
