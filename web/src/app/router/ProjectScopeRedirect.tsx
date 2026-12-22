import { routes } from "@/app/router/paths";
import { RouteFallback } from "@/app/router/RouteFallback";
import { useModelSelection } from "@/features/projects/hooks/useModelSelection";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageStack } from "@/shared/components/layout/PageStack";
import { Button } from "@/shared/components/ui/Button";
import { Bot, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Navigate, useLocation, useNavigate } from "react-router-dom";

export type ProjectScopeSection =
  | "overview"
  | "deployment"
  | "monitoring"
  | "evolution"
  | "ct"
  | "settings";

const SECTION_TITLE_KEYS: Record<ProjectScopeSection, string> = {
  overview: "navigation.home",
  deployment: "navigation.deployment",
  monitoring: "navigation.driftMonitoring",
  evolution: "navigation.modelEvolution",
  ct: "navigation.continuousTraining",
  settings: "navigation.projectSettings",
};

function buildSectionPath(
  section: ProjectScopeSection,
  modelId: string,
): string {
  switch (section) {
    case "overview":
      return routes.projectOverview(modelId);
    case "deployment":
      return routes.projectDeployment(modelId);
    case "monitoring":
      return routes.projectMonitoring(modelId);
    case "evolution":
      return routes.projectEvolution(modelId);
    case "ct":
      return routes.projectCt(modelId);
    case "settings":
      return routes.projectSettings(modelId);
  }
}

export function ProjectScopeRedirect({
  section,
}: {
  section: ProjectScopeSection;
}) {
  const { selectedModel, loading } = useModelSelection();
  const location = useLocation();
  const navigate = useNavigate();
  const { t } = useTranslation("common");

  if (loading) return <RouteFallback />;

  if (selectedModel) {
    return (
      <Navigate
        to={{
          pathname: buildSectionPath(section, selectedModel.id),
          search: location.search,
        }}
        replace
      />
    );
  }

  return (
    <PageStack fillHeight className="w-full">
      <PageHeader title={t(SECTION_TITLE_KEYS[section])} />
      <Placeholder
        title={t("modelSelector.empty")}
        description={t("modelSelector.noProjectDescription")}
        icon={<Bot className="h-6 w-6" />}
        action={
          <Button
            size="md"
            icon={<Plus className="h-4 w-4" />}
            onClick={() => navigate(routes.newProject)}
          >
            {t("actions.newProject")}
          </Button>
        }
      />
    </PageStack>
  );
}
