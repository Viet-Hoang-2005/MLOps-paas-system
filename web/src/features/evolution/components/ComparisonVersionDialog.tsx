import { useVersionDetail } from "@/features/evolution/hooks/useVersionDetail";

import { useState } from "react";

import { useTranslation } from "react-i18next";
import type { ModelVersion } from "@/features/evolution/types";
import { comparisonRows } from "@/features/evolution/evolutionState";
import { BaseDialog } from "@/shared/components/dialogs/BaseDialog";
import { Callout } from "@/shared/components/feedback/Callout";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Select, type SelectOption } from "@/shared/components/ui/Select";
import { getApiErrorMessage } from "@/shared/api/errors";
import { VersionRecords } from "./VersionRecords";

export function ComparisonVersionDialog({
  projectId,
  versions,
  selectedId,
  onClose,
  restoreFocus,
}: {
  projectId: string;
  versions: ModelVersion[];
  selectedId: string;
  onClose: () => void;
  restoreFocus: () => void;
}) {
  const { t } = useTranslation("evolution");
  const [leftId, setLeftId] = useState(selectedId);
  const [rightId, setRightId] = useState(
    versions.find((version) => version.id !== selectedId)?.id ?? "",
  );
  const left = useVersionDetail(
    leftId,
    versions.some((version) => version.id === leftId),
  );
  const right = useVersionDetail(
    rightId,
    versions.some((version) => version.id === rightId),
  );
  const valid =
    leftId !== rightId &&
    left.data?.id === leftId &&
    right.data?.id === rightId &&
    left.data?.project_id === projectId &&
    right.data?.project_id === projectId;
  const error = left.error || right.error;
  const rows = valid
    ? comparisonRows(left.data!, right.data!).map((row) => ({
        ...row,
        key:
          row.key === "flavor"
            ? t("workspace.flavor")
            : row.key === "requirements"
              ? t("workspace.requirements")
              : row.key,
      }))
    : [];
  const versionOptions: SelectOption[] = versions.map((version) => ({
    value: version.id,
    label: `v${version.version}`,
  }));
  return (
    <BaseDialog
      title={t("workspace.compare")}
      onClose={onClose}
      description={t("workspace.compareDescription")}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        restoreFocus();
      }}
      className="w-[min(84vw,62rem)]"
    >
      <div className="flex flex-col gap-page">
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label={t("workspace.left")}
            value={leftId}
            onChange={setLeftId}
            options={versionOptions}
          />
          <Select
            label={t("workspace.right")}
            value={rightId}
            onChange={setRightId}
            options={versionOptions}
          />
        </div>
        {error ? (
          <Placeholder
            variant="error"
            compact
            description={getApiErrorMessage(
              error,
              t("workspace.comparisonLoadFailed"),
            )}
            onRetry={() => {
              void left.refetch();
              void right.refetch();
            }}
          />
        ) : left.isLoading || right.isLoading ? (
          <Loading size="md" text={t("workspace.loading")} className="py-8" />
        ) : !valid ? (
          <Callout
            variant="info"
            description={t("workspace.chooseDifferent")}
          />
        ) : (
          <VersionRecords
            key={`${leftId}:${rightId}`}
            rows={rows}
            columns={[
              { key: "key", title: t("workspace.field") },
              { key: "left", title: `v${left.data!.version}` },
              { key: "right", title: `v${right.data!.version}` },
            ]}
            empty={t("workspace.missing")}
          />
        )}
      </div>
    </BaseDialog>
  );
}
