import { ApiKeyDialog } from "@/features/api-keys/components/ApiKeyDialog";
import { useApiKeyForm } from "@/features/api-keys/hooks/useApiKeyForm";
import { useApiTokens } from "@/features/api-keys/hooks/useApiTokens";
import type { APIKeyRecord } from "@/features/api-keys/types";
import { useModelProjects } from "@/features/projects/hooks/useModelProjects";
import type { ModelProject } from "@/features/projects/types";
import { Badge } from "@/shared/components/Badge";
import { Button } from "@/shared/components/Button";
import { Input } from "@/shared/components/Input";
import { PageHeader } from "@/shared/components/PageHeader";
import { Table } from "@/shared/components/Table";
import { TextArea } from "@/shared/components/TextArea";
import { Title } from "@/shared/components/Title";
import { toast } from "@/shared/lib/toastStore";
import type { ColumnDef } from "@tanstack/react-table";
import { Copy } from "lucide-react";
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
        <input
          type="checkbox"
          aria-label={t("allowModel", { name: row.original.name })}
          className="h-4 w-4 rounded-compact border-input accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          checked={apiKeyModels.includes(row.original.id)}
          onChange={(event) => {
            const nextIds = event.target.checked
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
      cell: ({ row }) => {
        const deletionState = row.original.deletion_state;
        const lifecycleStatus = row.original.lifecycle_status ?? "registered";
        const variant =
          deletionState === "delete_failed"
            ? "danger"
            : deletionState === "deleting"
              ? "warning"
              : lifecycleStatus === "running"
                ? "success"
                : "neutral";

        const label =
          deletionState === "delete_failed"
            ? tCommon("statuses.delete_failed")
            : deletionState === "deleting"
              ? tCommon("statuses.deleting")
              : lifecycleStatus === "running"
                ? tCommon("statuses.running")
                : lifecycleStatus === "preview"
                  ? tCommon("statuses.preview")
                  : tCommon("statuses.registered");

        return <Badge variant={variant}>{label}</Badge>;
      },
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
    <div className="flex w-full flex-col space-y-6">
      <PageHeader
        title={keyId ? t("editTitle") : t("createTitle")}
        back
      />

      <div className="space-y-6">
        <div className="space-y-8 rounded-surface border border-border bg-surface p-6">
          <section className="space-y-5">
            <Title
              title={t("metadataTitle")}
              description={t("metadataDescription")}
            />
            <Input
              id="input-api-key-name"
              label={t("keyName")}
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
          </section>

          <hr className="border-border" />

          <section className="space-y-5">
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
          </section>

          <hr className="border-border" />

          <section className="space-y-5">
            <Title
              title={t("python")}
              description={t("pythonDescription")}
            />
            <div className="relative overflow-hidden rounded-surface border border-terminal-border bg-terminal">
              <pre className="custom-scrollbar overflow-x-auto p-4 font-mono text-style-code text-color-terminal-foreground">
                <span className="text-color-syntax-keyword">import</span>{" "}
                <span className="text-color-syntax-type">requests</span>
                {"\n\n"}
                <span className="text-color-syntax-property">
                  API_URL
                </span> ={" "}
                <span className="text-color-syntax-string">
                  "your_api_endpoint_url"
                </span>
                {"\n"}
                <span className="text-color-syntax-property">
                  API_KEY
                </span> ={" "}
                <span className="text-color-syntax-string">
                  "your_api_key_here"
                </span>
                {"\n\n"}
                <span className="text-color-syntax-variable">
                  headers
                </span> = {"{\n"}
                {"    "}
                <span className="text-color-syntax-string">
                  "X-API-Key"
                </span>:{" "}
                <span className="text-color-syntax-property">API_KEY</span>,
                {"\n"}
                {"    "}
                <span className="text-color-syntax-string">"Content-Type"</span>
                :{" "}
                <span className="text-color-syntax-string">
                  "application/json"
                </span>
                {"\n"}
                {"}\n\n"}
                <span className="text-color-syntax-variable">
                  payload
                </span> = {"{\n"}
                {"    "}
                <span className="text-color-syntax-string">
                  "features"
                </span>: {"{\n"}
                {"        "}
                <span className="text-color-syntax-string">
                  "Src Port"
                </span>: <span className="text-color-syntax-number">443</span>,
                {"\n"}
                {"        "}
                <span className="text-color-syntax-comment">
                  # Add other features...
                </span>
                {"\n"}
                {"    }\n"}
                {"}\n\n"}
                <span className="text-color-syntax-variable">
                  response
                </span> ={" "}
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
              </pre>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(
                    `import requests\n\nAPI_URL = "http://localhost:5000/predict"\nAPI_KEY = "your_api_key_here"\n\nheaders = {\n    "X-API-Key": API_KEY,\n    "Content-Type": "application/json"\n}\n\npayload = {\n    "features": {\n        "Src Port": 443,\n        # Add other features...\n    }\n}\n\nresponse = requests.post(API_URL, json=payload, headers=headers)\nprint(response.json())`,
                  );
                  toast.success(t("codeCopied"));
                }}
                className="absolute right-3 top-3 rounded-compact bg-terminal-header p-2 text-color-terminal-muted shadow-control ring-1 ring-terminal-border transition-colors hover:bg-terminal-border hover:text-color-terminal-foreground active:bg-terminal-muted"
                title={t("copyCode")}
              >
                <Copy className="h-4 w-4" />
              </button>
            </div>
          </section>
        </div>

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
    </div>
  );
}
