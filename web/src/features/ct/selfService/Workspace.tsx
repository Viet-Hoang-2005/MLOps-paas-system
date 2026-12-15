import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import { Loading } from "@/shared/components/feedback/Loading";
import { loadWorkspace, type Workspace } from "./fixtures";
import { Datasets } from "./Datasets";
import { Revisions } from "./Revisions";

export default function FixtureWorkspace({
  projectId,
  tenant,
  tab,
}: {
  projectId: string;
  tenant: string;
  tab: "datasets" | "revisions";
}) {
  const client = useQueryClient();
  const queryKey = ctQueryKeys.selfService(projectId, tenant);
  const { data } = useQuery({
    queryKey,
    queryFn: () => loadWorkspace(projectId),
    staleTime: Infinity,
  });
  const { t } = useTranslation("ct");
  if (!data) return <Loading />;
  function update(change: (value: Workspace) => Workspace) {
    client.setQueryData<Workspace>(queryKey, (old) => old && change(old));
  }
  return (
    <section className="min-w-0 space-y-4">
      <p className="text-style-caption text-color-muted-foreground">
        {t("self.notice")}
      </p>
      {tab === "datasets" ? (
        <Datasets
          projectId={projectId}
          snapshots={data.snapshots}
          update={update}
        />
      ) : (
        <Revisions workspace={data} projectId={projectId} update={update} />
      )}
    </section>
  );
}
