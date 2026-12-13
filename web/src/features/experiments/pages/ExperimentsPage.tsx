import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { routes } from "@/app/router/paths";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import {
  ReportError,
  ReportMeta,
} from "@/features/experiments/components/ReportMeta";
import { useBenchmarks } from "@/features/experiments/hooks/useBenchmarks";

export default function ExperimentsPage() {
  const { t } = useTranslation("experiments");
  const reports = useBenchmarks();
  return (
    <div className="space-y-5">
      <PageHeader title={t("title")} />
      {reports.isPending ? (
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
