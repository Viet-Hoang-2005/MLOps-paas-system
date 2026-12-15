import { useSelfService } from "@/features/ct/selfService/useSelfService";
import { useModelSelection } from "@/features/projects/hooks/useModelSelection";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { routes } from "@/app/router/paths";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { Button } from "@/shared/components/ui/Button";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import {
  ReportError,
  ReportMeta,
} from "@/features/experiments/components/ReportMeta";
import { useBenchmarks } from "@/features/experiments/hooks/useBenchmarks";
import { useReplays } from "@/features/experiments/hooks/useReplays";
import { accessDenied } from "@/features/experiments/api/experimentsApi";
import { ReplayCatalogSection } from "@/features/experiments/components/ReplayCatalog";
import { ReplayError } from "@/features/experiments/components/ReplayDetails";

export default function ExperimentsPage() {
  const { t } = useTranslation("experiments");
  const { selectedModel } = useModelSelection();
  const access = useSelfService(selectedModel?.id ?? "");
  const tabs = (["datasets", "revisions", "replay"] as const).filter(
    (tab) => !access.isError && access.data?.[tab],
  );
  const reports = useBenchmarks();
  const replays = useReplays(true);
  const noReports = accessDenied(reports.error);
  const noReplays = accessDenied(replays.error);
  return (
    <div className="space-y-5">
      <PageHeader
        title={t("common:navigation.experiments")}
        actions={
          reports.isSuccess && (
            <Button asChild variant="secondary">
              <Link to={routes.resilience}>{t("resilience.title")}</Link>
            </Button>
          )
        }
      />
      {selectedModel && tabs.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {tabs.map((tab) => (
            <Button key={tab} variant="secondary" asChild>
              <Link to={routes.projectCt(selectedModel.id) + "?tab=" + tab}>
                {t("ct:tabs." + tab)}
              </Link>
            </Button>
          ))}
        </div>
      )}
      {noReports && noReplays && !tabs.length && !access.isFetching && (
        <Placeholder variant="error" title={t("denied")} />
      )}
      {replays.isPending ? (
        <Loading />
      ) : noReplays ? null : replays.isError ? (
        <ReplayError error={replays.error} retry={replays.refetch} />
      ) : (
        <ReplayCatalogSection catalog={replays.data} />
      )}
      {!noReports && <h2 className="text-style-section-title">{t("title")}</h2>}
      {noReports ? null : reports.isPending ? (
        <Loading />
      ) : reports.isError ? (
        <ReportError error={reports.error} retry={reports.refetch} />
      ) : !reports.data.length ? (
        <Placeholder title={t("empty")} />
      ) : (
        <ul className="divide-y divide-border rounded-surface border border-border bg-surface">
          {reports.data.map((report) => (
            <li key={report.id} className="space-y-3 p-5">
              <Link
                className="break-words text-style-heading text-color-primary underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring"
                to={routes.benchmark(report.id)}
              >
                {report.name}
              </Link>
              <ReportMeta report={report} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
