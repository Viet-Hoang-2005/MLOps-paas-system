import { TrainingAssignmentForm } from "@/features/training/components/TrainingAssignmentForm";

import { useWorkspaceJob } from "@/features/training/hooks/useTrainingJob";

import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";

import { useNavigate, useParams } from "react-router-dom";

import { useTranslation } from "react-i18next";

import { PageHeader } from "@/shared/components/layout/PageHeader";
import { Button } from "@/shared/components/ui/Button";
import { getApiErrorMessage } from "@/shared/api/errors";

export default function TrainingJobProjectPage() {
  const { workspaceId = "", jobId = "" } = useParams();
  const navigate = useNavigate();
  const { t } = useTranslation("training");
  const query = useWorkspaceJob(workspaceId, jobId);
  const back = () =>
    navigate(`/dashboard/training/workspaces/${workspaceId}/job/${jobId}`);
  const job = query.data;
  return (
    <section className="flex flex-1 flex-col space-y-5">
      <PageHeader title={t("studio.assignProject")} back onBack={back} />
      {query.isError ? (
        <Placeholder
          variant="error"
          description={getApiErrorMessage(query.error, t("studio.failed"))}
          action={
            <Button variant="secondary" onClick={() => void query.refetch()}>
              {t("studio.reload")}
            </Button>
          }
        />
      ) : !job ? (
        <Placeholder>
          <Loading size="lg" text={t("statuses.loading", { ns: "common" })} />
        </Placeholder>
      ) : job.status !== "completed" ||
        !job.output_available ||
        job.deletion_pending ? (
        <Placeholder description={t("studio.noOutput")} />
      ) : (
        <TrainingAssignmentForm key={job.id} job={job} />
      )}
    </section>
  );
}
