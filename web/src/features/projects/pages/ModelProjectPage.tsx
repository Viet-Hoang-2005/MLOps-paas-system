import { routes } from "@/app/router/paths";
import { ModelProjectTable } from "@/features/projects/components/ModelProjectTable";
import { useModelProjects } from "@/features/projects/hooks/useModelProjects";
import type { ModelProject } from "@/features/projects/types";
import { getApiErrorMessage } from "@/shared/api/errors";
import { Button } from "@/shared/components/ui/Button";
import { CardSummary } from "@/shared/components/ui/Card";
import { Callout } from "@/shared/components/feedback/Callout";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { FilterBar } from "@/shared/components/layout/FilterBar";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { Search } from "@/shared/components/ui/Search";
import { Select } from "@/shared/components/ui/Select";
import { formatNumber } from "@/shared/i18n/formatters";
import {
  AlertTriangle,
  Bot,
  Box,
  CheckCircle2,
  PauseCircle,
  Plus,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

function needsAttention(project: ModelProject): boolean {
  return (
    project.deletion_state === "delete_failed" ||
    project.endpoint_status === "unhealthy" ||
    project.endpoint_status === "deploy_failed"
  );
}

export default function ModelProjectPage() {
  const { t, i18n } = useTranslation("projects");
  const { t: tCommon } = useTranslation("common");
  const navigate = useNavigate();
  const projects = useModelProjects();
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [frameworkFilter, setFrameworkFilter] = useState("all");
  const [accessFilter, setAccessFilter] = useState("all");

  const allProjects = useMemo(
    () => projects.data?.models ?? [],
    [projects.data?.models],
  );

  const summary = useMemo(() => {
    let running = 0;
    let attention = 0;
    for (const item of allProjects) {
      if (needsAttention(item)) {
        attention += 1;
      } else if (
        item.lifecycle_status === "running" &&
        item.deletion_state !== "deleting"
      ) {
        running += 1;
      }
    }
    return {
      total: allProjects.length,
      running,
      attention,
      stopped: Math.max(0, allProjects.length - running - attention),
    };
  }, [allProjects]);

  const frameworkOptions = useMemo(() => {
    const flavors = Array.from(
      new Set(
        allProjects
          .map((item) => item.flavor)
          .filter((flavor): flavor is NonNullable<ModelProject["flavor"]> =>
            Boolean(flavor),
          ),
      ),
    ).sort();
    return [
      { value: "all", label: t("workflow.allFrameworks") },
      ...flavors.map((flavor) => ({ value: flavor, label: flavor })),
    ];
  }, [allProjects, t]);

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    statusFilter !== "all" ||
    frameworkFilter !== "all" ||
    accessFilter !== "all";

  const resetFilters = () => {
    setSearchQuery("");
    setStatusFilter("all");
    setFrameworkFilter("all");
    setAccessFilter("all");
  };

  const filteredProjects = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return allProjects.filter((project) => {
      if (query) {
        const name = project.name?.toLowerCase() ?? "";
        const description = project.description?.toLowerCase() ?? "";
        const flavor = project.flavor?.toLowerCase() ?? "";
        if (
          !name.includes(query) &&
          !description.includes(query) &&
          !flavor.includes(query)
        ) {
          return false;
        }
      }
      if (statusFilter === "attention") {
        if (!needsAttention(project)) return false;
      } else if (
        statusFilter !== "all" &&
        project.lifecycle_status !== statusFilter
      ) {
        return false;
      }
      if (frameworkFilter !== "all" && project.flavor !== frameworkFilter) {
        return false;
      }
      if (accessFilter !== "all" && project.access_mode !== accessFilter) {
        return false;
      }
      return true;
    });
  }, [
    allProjects,
    searchQuery,
    statusFilter,
    frameworkFilter,
    accessFilter,
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("workflow.projects")}
        actions={
          <Button
            size="md"
            icon={<Plus className="h-4 w-4" />}
            onClick={() => navigate(routes.newProject)}
          >
            {t("workflow.newProject")}
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <CardSummary
          label={t("workflow.summaryTotal")}
          value={formatNumber(summary.total, i18n.language)}
          icon={<Box className="h-5 w-5" />}
        />
        <CardSummary
          label={t("workflow.summaryRunning")}
          value={formatNumber(summary.running, i18n.language)}
          icon={<CheckCircle2 className="h-5 w-5" />}
          tone={summary.running > 0 ? "success" : "default"}
        />
        <CardSummary
          label={t("workflow.summaryAttention")}
          value={formatNumber(summary.attention, i18n.language)}
          icon={<AlertTriangle className="h-5 w-5" />}
          tone={summary.attention > 0 ? "error" : "default"}
        />
        <CardSummary
          label={t("workflow.summaryStopped")}
          value={formatNumber(summary.stopped, i18n.language)}
          icon={<PauseCircle className="h-5 w-5" />}
        />
      </div>

      <FilterBar hasActiveFilters={hasActiveFilters} onReset={resetFilters}>
        <Search
          wrapperClassName="w-full sm:w-72"
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
          onClear={() => setSearchQuery("")}
          placeholder={t("workflow.search")}
          clearAriaLabel={t("workflow.clearSearch")}
        />
        <div className="w-full sm:w-44">
          <Select
            size="md"
            aria-label={t("workflow.filterStatus")}
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: "all", label: t("workflow.allStatuses") },
              { value: "running", label: t("workflow.running") },
              { value: "registered", label: t("workflow.registered") },
              { value: "preview", label: t("workflow.preview") },
              { value: "attention", label: t("workflow.statusAttention") },
            ]}
          />
        </div>
        <div className="w-full sm:w-44">
          <Select
            size="md"
            aria-label={t("workflow.filterFramework")}
            value={frameworkFilter}
            onChange={setFrameworkFilter}
            options={frameworkOptions}
          />
        </div>
        <div className="w-full sm:w-40">
          <Select
            size="md"
            aria-label={t("workflow.filterAccess")}
            value={accessFilter}
            onChange={setAccessFilter}
            options={[
              { value: "all", label: t("workflow.allAccess") },
              { value: "private", label: tCommon("fields.private") },
              { value: "public", label: tCommon("fields.public") },
            ]}
          />
        </div>
      </FilterBar>

      {projects.isError && (
        <Callout
          variant="danger"
          role="alert"
          description={`${projects.data ? `${t("workflow.staleData")} ` : ""}${getApiErrorMessage(projects.error, t("workflow.failed"))}`}
          action={
            <Button
              size="sm"
              variant="secondary"
              loading={projects.isFetching}
              onClick={() => void projects.refetch()}
            >
              {t("workflow.retryLoad")}
            </Button>
          }
        />
      )}

      {!projects.isLoading && !projects.isError && allProjects.length === 0 ? (
        <Placeholder
          icon={<Bot className="h-6 w-6" />}
          title={t("workflow.noProjectsTitle")}
          description={t("workflow.noProjectsDesc")}
          action={
            <Button
              size="md"
              icon={<Plus className="h-4 w-4" />}
              onClick={() => navigate(routes.newProject)}
            >
              {t("workflow.newProject")}
            </Button>
          }
        />
      ) : (
        !(projects.isError && !projects.data) && (
          <ModelProjectTable
            data={filteredProjects}
            loading={projects.isLoading}
            emptyMessage={
              hasActiveFilters ? t("workflow.noMatches") : undefined
            }
          />
        )
      )}
    </div>
  );
}
