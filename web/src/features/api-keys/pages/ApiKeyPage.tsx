import { ApiKeyDialog } from "@/features/api-keys/components/ApiKeyDialog";
import { useApiTokens as useApiKeys } from "@/features/api-keys/hooks/useApiTokens";
import type { APIKeyRecord } from "@/features/api-keys/types";
import { useModelProjects } from "@/features/projects/hooks/useModelProjects";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { FilterBar } from "@/shared/components/layout/FilterBar";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageStack } from "@/shared/components/layout/PageStack";
import { Select, type SelectOption } from "@/shared/components/ui/Select";
import { Table } from "@/shared/components/data-display/Table";
import { formatDateTime } from "@/shared/i18n/formatters";
import type { ColumnDef } from "@tanstack/react-table";
import { Edit3, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

export default function DeveloperSettingPage() {
  const { t, i18n } = useTranslation("apiKeys");
  const { t: tCommon } = useTranslation("common");
  const navigate = useNavigate();
  const { data: modelsData } = useModelProjects();
  const models = useMemo(() => modelsData?.models ?? [], [modelsData?.models]);
  const modelIdToName = useMemo(
    () => Object.fromEntries(models.map((m) => [m.id, m.name])),
    [models],
  );

  const {
    apiKeys,
    loading,
    createdApiKey,
    setCreatedApiKey,
    handleDeleteAPIKey,
    handleRegenerateAPIKey,
    handleCopyCreatedKey,
  } = useApiKeys();

  const handleDone = () => setCreatedApiKey(null);
  const [pendingAction, setPendingAction] = useState<{
    kind: "regenerate" | "delete";
    key: APIKeyRecord;
  } | null>(null);

  const [scopeFilter, setScopeFilter] = useState("all");

  const scopeOptions = useMemo<SelectOption[]>(() => {
    const options: SelectOption[] = [
      { value: "all", label: t("allScopes") },
      { value: "all_models", label: t("allModels") },
    ];
    const seenIds = new Set<string>();
    for (const model of models) {
      seenIds.add(model.id);
      options.push({
        value: model.id,
        label: model.name,
      });
    }
    for (const key of apiKeys) {
      for (const id of key.allowed_models || []) {
        if (!seenIds.has(id)) {
          seenIds.add(id);
          options.push({
            value: id,
            label: modelIdToName[id] || t("unknownModel", { id }),
          });
        }
      }
    }
    return options;
  }, [apiKeys, modelIdToName, models, t]);

  const filteredApiKeys = useMemo(() => {
    if (scopeFilter === "all") return apiKeys;
    if (scopeFilter === "all_models") {
      return apiKeys.filter((key) => key.scope === "all");
    }
    return apiKeys.filter((key) => key.allowed_models?.includes(scopeFilter));
  }, [apiKeys, scopeFilter]);

  const columns: ColumnDef<APIKeyRecord>[] = [
    {
      accessorKey: "name",
      header: tCommon("fields.name"),
      cell: ({ row }) => (
        <Button
          variant="link"
          size="inline"
          className="text-left"
          onClick={() => navigate(`/dashboard/api-keys/${row.original.id}`)}
        >
          {row.original.name}
        </Button>
      ),
    },
    {
      accessorKey: "key_prefix",
      header: t("keyPrefix"),
      cell: ({ row }) => (
        <code className="font-mono text-style-caption text-color-foreground">
          {row.original.key_prefix ? `${row.original.key_prefix}…` : "—"}
        </code>
      ),
    },
    {
      accessorKey: "description",
      header: tCommon("fields.description"),
      cell: ({ row }) => (
        <span className="line-clamp-2 max-w-sm text-style-body text-color-muted-foreground">
          {row.original.description || t("noDescription")}
        </span>
      ),
    },
    {
      id: "models",
      header: t("modelScope"),
      enableSorting: false,
      cell: ({ row }) => {
        const record = row.original;
        const scope = record.scope;
        if (scope === "all") {
          return <Badge variant="primary">{t("allModels")}</Badge>;
        }
        if (!record.allowed_models || record.allowed_models.length === 0) {
          return <Badge variant="danger">{t("noModels")}</Badge>;
        }
        return (
          <div className="flex max-w-xs flex-wrap gap-1">
            {record.allowed_models.map((id) => {
              const name = modelIdToName[id];
              return (
                <Badge key={id} variant={name ? "neutral" : "warning"}>
                  {name || t("removedModel", { id: id.slice(0, 8) })}
                </Badge>
              );
            })}
          </div>
        );
      },
    },
    {
      accessorKey: "created_at",
      header: t("created"),
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-color-muted-foreground">
          {formatDateTime(row.original.created_at, i18n.language)}
        </span>
      ),
    },
    {
      id: "actions",
      header: tCommon("fields.actions"),
      enableSorting: false,
      cell: ({ row }) => {
        const record = row.original;
        return (
          <div className="flex items-center gap-1">
            <Button
              size="icon"
              variant="ghost"
              aria-label={t("edit")}
              title={t("edit")}
              icon={<Edit3 className="h-4 w-4" />}
              onClick={() => navigate(`/dashboard/api-keys/${record.id}`)}
            />
            <Button
              size="icon"
              variant="ghost"
              aria-label={t("regenerate")}
              title={t("regenerate")}
              icon={<RefreshCw className="h-4 w-4" />}
              onClick={() =>
                setPendingAction({ kind: "regenerate", key: record })
              }
            />
            <Button
              size="icon"
              variant="ghost"
              aria-label={t("delete")}
              title={t("delete")}
              icon={<Trash2 className="h-4 w-4" />}
              className="text-color-danger hover:text-color-danger-hover"
              onClick={() => setPendingAction({ kind: "delete", key: record })}
            />
          </div>
        );
      },
    },
  ];

  return (
    <PageStack>
      <PageHeader
        title={t("developerTitle")}
        description={t("pageDescription")}
      />

      <FilterBar
        hasActiveFilters={scopeFilter !== "all"}
        onReset={() => setScopeFilter("all")}
        actions={
          <Button
            id="btn-create-api-key"
            size="md"
            icon={<Plus className="h-4 w-4" />}
            onClick={() => navigate("/dashboard/api-keys/new")}
          >
            {t("createTitle")}
          </Button>
        }
      >
        <div className="w-full sm:w-64">
          <Select
            size="md"
            className="text-style-body"
            value={scopeFilter}
            onChange={setScopeFilter}
            options={scopeOptions}
            placeholder={t("filterByScope")}
          />
        </div>
      </FilterBar>

      <Table
        columns={columns}
        data={filteredApiKeys}
        getRowId={(key) => key.id}
        loading={loading}
        pageSize={10}
        emptyMessage={
          scopeFilter !== "all" ? t("noMatchingKeys") : t("empty")
        }
      />

      {createdApiKey && (
        <ApiKeyDialog
          title={t("regeneratedTitle")}
          description={t("regeneratedDescription")}
          apiKey={createdApiKey.api_key}
          onClose={handleDone}
          onCopy={handleCopyCreatedKey}
        />
      )}
      <ConfirmDialog
        open={Boolean(pendingAction)}
        title={
          pendingAction?.kind === "delete"
            ? t("delete")
            : t("regenerate")
        }
        description={
          pendingAction?.kind === "delete"
            ? t("deleteDescription", { name: pendingAction.key.name })
            : t("regenerateDescription", {
                name: pendingAction?.key.name,
              })
        }
        confirmText={
          pendingAction?.kind === "delete"
            ? t("deleteKey")
            : t("regenerateKey")
        }
        tone={pendingAction?.kind === "delete" ? "danger" : "default"}
        onConfirm={() => {
          if (pendingAction?.kind === "delete")
            void handleDeleteAPIKey(pendingAction.key);
          if (pendingAction?.kind === "regenerate")
            void handleRegenerateAPIKey(pendingAction.key);
          setPendingAction(null);
        }}
        onCancel={() => setPendingAction(null)}
      />
    </PageStack>
  );
}
