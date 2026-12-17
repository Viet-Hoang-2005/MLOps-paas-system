import { CtContent } from "@/features/ct/components/CtContent";
import { Setup } from "./Setup";
import { Datasets } from "./Datasets";
import { Revisions } from "./Revisions";
import { Replay } from "./Replay";
import { Automation } from "./Automation";
import { useDatasetSnapshots, useRevisions } from "./useSelfService";
import type { ConfigurationAccess } from "./api";

export default function Workspace({
  projectId,
  access,
  tab,
  candidateEnabled,
}: {
  projectId: string;
  access: ConfigurationAccess;
  tab: "setup" | "datasets" | "revisions" | "replay" | "automation";
  candidateEnabled: boolean;
}) {
  const datasets = useDatasetSnapshots(
    projectId,
    tab !== "setup" && (access.datasets || access.replay),
  );
  const revisions = useRevisions(
    projectId,
    tab !== "setup" && tab !== "datasets",
  );
  if (tab === "setup") {
    return (
      <section className="min-w-0 space-y-4">
        <Setup projectId={projectId} />
      </section>
    );
  }
  return (
    <section className="min-w-0 space-y-4">
      {tab === "datasets" ? (
        <CtContent query={datasets}>
          {(data) => <Datasets projectId={projectId} snapshots={data} />}
        </CtContent>
      ) : tab === "replay" || tab === "automation" ? (
        <CtContent query={datasets}>
          {(snapshots) => (
            <CtContent query={revisions}>
              {(rows) =>
                tab === "automation" ? (
                  <Automation
                    projectId={projectId}
                    snapshots={snapshots}
                    revisions={rows}
                  />
                ) : (
                  <Replay
                    projectId={projectId}
                    snapshots={snapshots}
                    revisions={rows}
                    candidateEnabled={candidateEnabled}
                  />
                )
              }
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
