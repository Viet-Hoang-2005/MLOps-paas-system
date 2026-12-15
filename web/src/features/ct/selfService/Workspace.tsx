import { CtContent } from "@/features/ct/components/CtContent";
import { Datasets } from "./Datasets";
import { Revisions } from "./Revisions";
import { Replay } from "./Replay";
import { useDatasetSnapshots, useRevisions } from "./useSelfService";
import type { ConfigurationAccess } from "./api";

export default function Workspace({
  projectId,
  access,
  tab,
}: {
  projectId: string;
  access: ConfigurationAccess;
  tab: "datasets" | "revisions" | "replay";
}) {
  const datasets = useDatasetSnapshots(
    projectId,
    access.datasets || access.replay,
  );
  const revisions = useRevisions(projectId, tab !== "datasets");
  return (
    <section className="min-w-0 space-y-4">
      {tab === "datasets" ? (
        <CtContent query={datasets}>
          {(data) => <Datasets projectId={projectId} snapshots={data} />}
        </CtContent>
      ) : tab === "replay" ? (
        <CtContent query={datasets}>
          {(snapshots) => (
            <CtContent query={revisions}>
              {(rows) => (
                <Replay
                  projectId={projectId}
                  snapshots={snapshots}
                  revisions={rows}
                />
              )}
            </CtContent>
          )}
        </CtContent>
      ) : (
        <CtContent query={revisions}>
          {(rows) => (
            <Revisions
              projectId={projectId}
              snapshots={datasets.data ?? []}
              revisions={rows}
              canComputeBaseline={access.baseline}
            />
          )}
        </CtContent>
      )}
    </section>
  );
}
