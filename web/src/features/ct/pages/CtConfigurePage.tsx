import { lazy, Suspense } from "react";
import { Navigate, useParams, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { routes } from "@/app/router/paths";
import { accessStatus } from "@/features/ct/api/ctWorkspaceApi";
import { Configuration } from "@/features/ct/components/Configuration";
import {
  useCtConfigurationAccess,
  useRecipes,
} from "@/features/ct/hooks/useCtWorkspaceQueries";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageStack } from "@/shared/components/layout/PageStack";

const CtWorkspace = lazy(() => import("@/features/ct/components/CtWorkspace"));

const configTabs = [
  "setup",
  "datasets",
  "revisions",
  "automation",
  "configuration",
] as const;
type CtConfigTab = (typeof configTabs)[number];

export default function CtConfigurePage() {
  const { modelId } = useParams();
  if (!modelId) return <Navigate to={routes.ct} replace />;
  return <CtConfigureContent key={modelId} projectId={modelId} />;
}

function CtConfigureContent({ projectId }: { projectId: string }) {
  const { t } = useTranslation("ct");
  const [params] = useSearchParams();
  const query = useCtConfigurationAccess(projectId);
  const access = query.isError ? undefined : query.data;
  const canCheckAutomation = Boolean(access?.candidate && access?.revisions);
  const recipes = useRecipes(projectId, canCheckAutomation);
  const candidateEnabled =
    !recipes.isError && recipes.data?.candidate_enabled === true;
  const denied = accessStatus(query.error) === 403;
  const unavailable = accessStatus(query.error) === 404;

  const tabValue = params.get("tab");
  if (tabValue === "replay") {
    const next = new URLSearchParams(params);
    next.set("tab", "replay");
    return (
      <Navigate
        to={{ pathname: routes.projectCt(projectId), search: next.toString() }}
        replace
      />
    );
  }

  const availableTabs: CtConfigTab[] = [
    ...(access?.revisions || access?.datasets ? (["setup"] as const) : []),
    ...(access?.datasets ? (["datasets"] as const) : []),
    ...(access?.revisions ? (["revisions"] as const) : []),
    ...(candidateEnabled && access?.revisions ? (["automation"] as const) : []),
    ...(access?.research ? (["configuration"] as const) : []),
  ];

  const tab: CtConfigTab =
    configTabs.find((item) => item === tabValue) ?? availableTabs[0] ?? "setup";

  const canViewTab =
    tab === "setup"
      ? Boolean(access?.revisions || access?.datasets)
      : tab === "automation"
        ? Boolean(candidateEnabled && access?.revisions)
        : tab === "configuration"
          ? Boolean(access?.research)
          : Boolean(access?.[tab]);

  return (
    <PageStack fillHeight className="w-full tabular-nums">
      <PageHeader
        title={t("ui.configureTitle")}
        description={t("ui.configureDescription")}
        breadcrumbs={[
          { label: t("title"), to: routes.projectCt(projectId) },
          { label: t("ui.pillars.configuration") },
        ]}
        backLink={{ to: routes.projectCt(projectId), label: t("title") }}
      />

      {query.isPending ||
      (tab === "automation" && canCheckAutomation && recipes.isPending) ? (
        <Loading className="min-h-64" />
      ) : query.isError && !unavailable ? (
        denied ? (
          <Placeholder variant="error" title={t("self.denied")} />
        ) : (
          <Placeholder
            variant="error"
            title={t("self.error")}
            onRetry={() => void query.refetch()}
          />
        )
      ) : !access || !canViewTab ? (
        <Placeholder
          title={t("self.disabled")}
          description={
            tab === "automation" && access?.blocked_reasons?.candidate
              ? t("capability." + access.blocked_reasons.candidate)
              : undefined
          }
        />
      ) : tab === "configuration" ? (
        <Configuration projectId={projectId} />
      ) : (
        <Suspense fallback={<Loading className="min-h-64" />}>
          <CtWorkspace
            key={tab}
            projectId={projectId}
            access={access}
            tab={tab}
            candidateEnabled={candidateEnabled}
          />
        </Suspense>
      )}
    </PageStack>
  );
}
