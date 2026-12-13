import { Outlet, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useModelProjects } from "@/features/projects/hooks/useModelProjects";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { RouteFallback } from "./RouteFallback";
import NotFoundPage from "./NotFoundPage";

export default function ProjectRouteBoundary() {
  const { modelId } = useParams();
  const { t } = useTranslation("common");
  const projects = useModelProjects();
  if (projects.isPending) return <RouteFallback />;
  if (projects.isError && !projects.data) {
    return (
      <Placeholder
        variant="error"
        title={t("statuses.failed")}
        onRetry={() => void projects.refetch()}
      />
    );
  }
  if (!projects.data?.models.some((project) => project.id === modelId))
    return <NotFoundPage />;
  return <Outlet key={modelId} />;
}
