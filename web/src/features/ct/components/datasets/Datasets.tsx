import { useState } from "react";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Title } from "@/shared/components/layout/Title";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { DatasetSnapshotCard } from "./DatasetSnapshotCard";
import { DatasetUploadDialog } from "./DatasetUploadDialog";
import type { DatasetView } from "@/features/ct/workspaceTypes";

export function Datasets({
  projectId,
  snapshots,
}: {
  projectId: string;
  snapshots: DatasetView[];
}) {
  const { t } = useCtFormatters();
  const [open, setOpen] = useState(false);

  return (
    <div className="flex flex-col min-w-0 gap-section">
      <Title
        title={t("self.snapshots")}
        className="mb-0"
        action={
          <Button size="md" onClick={() => setOpen(true)}>{t("self.upload")}</Button>
        }
      />
      {open && (
        <DatasetUploadDialog
          projectId={projectId}
          onClose={() => setOpen(false)}
        />
      )}
      {!snapshots.length ? (
        <Placeholder
          title={t("self.empty")}
          action={
            <Button onClick={() => setOpen(true)}>{t("self.upload")}</Button>
          }
        />
      ) : (
        <Card padding="none">
          <ul className="divide-y divide-border">
            {snapshots.map((snapshot) => (
              <DatasetSnapshotCard
                key={snapshot.id}
                projectId={projectId}
                snapshot={snapshot}
              />
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
