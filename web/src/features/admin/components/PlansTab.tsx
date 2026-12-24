import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import { adminApi } from "@/features/admin/api/adminApi";
import { adminQueryKeys } from "@/features/admin/queryKeys";
import type { AdminPlan } from "@/features/admin/types";
import { getApiErrorMessage } from "@/shared/api/errors";
import { BaseDialog } from "@/shared/components/dialogs/BaseDialog";
import { Table } from "@/shared/components/data-display/Table";
import { Callout } from "@/shared/components/feedback/Callout";
import { Loading } from "@/shared/components/feedback/Loading";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Input } from "@/shared/components/ui/Input";
import { Picker } from "@/shared/components/ui/Picker";
import { PenLine, Plus } from "lucide-react";

function nullableInt(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

export function PlansTab() {
  const { t } = useTranslation("admin");
  const { t: tCommon } = useTranslation("common");
  const client = useQueryClient();
  const query = useQuery({
    queryKey: adminQueryKeys.plans(),
    queryFn: ({ signal }) => adminApi.plans(signal),
  });

  const [editing, setEditing] = useState<AdminPlan | "new" | null>(null);
  const [name, setName] = useState("");
  const [liveEnabled, setLiveEnabled] = useState(true);
  const [candidateEnabled, setCandidateEnabled] = useState(false);
  const [replayEnabled, setReplayEnabled] = useState(true);
  const [maxWindows, setMaxWindows] = useState("");
  const [maxPredictions, setMaxPredictions] = useState("");
  const [maxVcpu, setMaxVcpu] = useState("");
  const [maxMatrixCells, setMaxMatrixCells] = useState("18");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function openNew() {
    setEditing("new");
    setName("");
    setReplayEnabled(true);
    setLiveEnabled(true);
    setCandidateEnabled(false);
    setMaxWindows("");
    setMaxPredictions("");
    setMaxVcpu("");
    setMaxMatrixCells("18");
    setError("");
    setNotice("");
  }

  function openEdit(plan: AdminPlan) {
    setEditing(plan);
    setName(plan.name);
    setReplayEnabled(plan.replay_enabled);
    setLiveEnabled(plan.live_ct_enabled);
    setCandidateEnabled(plan.candidate_enabled);
    setMaxWindows(plan.max_windows != null ? String(plan.max_windows) : "");
    setMaxPredictions(
      plan.max_predictions != null ? String(plan.max_predictions) : "",
    );
    setMaxVcpu(
      plan.max_candidate_vcpu_seconds != null
        ? String(plan.max_candidate_vcpu_seconds)
        : "",
    );
    setMaxMatrixCells(
      plan.max_matrix_cells != null ? String(plan.max_matrix_cells) : "",
    );
    setError("");
    setNotice("");
  }

  async function save() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const payload = {
        replay_enabled: replayEnabled,
        live_ct_enabled: liveEnabled,
        candidate_enabled: candidateEnabled,
        max_windows: nullableInt(maxWindows),
        max_predictions: nullableInt(maxPredictions),
        max_candidate_vcpu_seconds: nullableInt(maxVcpu),
        max_matrix_cells: nullableInt(maxMatrixCells),
      };
      if (editing === "new") {
        await adminApi.createPlan({ name: name.trim(), ...payload });
      } else if (editing) {
        await adminApi.updatePlan(editing.id, payload);
      }
      setEditing(null);
      setNotice(t("plans.saved"));
      await Promise.all([
        client.invalidateQueries({ queryKey: adminQueryKeys.plans() }),
        client.invalidateQueries({ queryKey: ctQueryKeys.all }),
      ]);
    } catch (failure) {
      setError(getApiErrorMessage(failure, t("error")));
    } finally {
      setBusy(false);
    }
  }

  if (query.isPending) return <Loading className="min-h-40" />;

  return (
    <div className="flex flex-col gap-section">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-style-section-title">{t("plans.title")}</h3>
        <Button
          variant="primary"
          size="md"
          icon={<Plus className="w-4 h-4" />}
          onClick={openNew}
        >
          {t("plans.newPlan")}
        </Button>
      </div>

      {error && !editing && <Callout variant="danger" title={error} />}
      {notice && <Callout variant="success" title={notice} />}

      {editing && (
        <BaseDialog
          title={editing === "new" ? t("plans.newPlan") : t("plans.editPlan")}
          className="max-w-2xl"
          disabled={busy}
          onClose={() => setEditing(null)}
          footer={
            <>
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => setEditing(null)}
              >
                {t("plans.cancel")}
              </Button>
              <Button
                type="submit"
                form="admin-plan-form"
                variant="primary"
                loading={busy}
                disabled={busy || (editing === "new" && !name.trim())}
              >
                {editing === "new" ? t("plans.create") : t("plans.save")}
              </Button>
            </>
          }
        >
          <form
            id="admin-plan-form"
            className="flex flex-col gap-section"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            {error && <Callout variant="danger" title={error} />}
            <Input
              label={t("plans.name")}
              value={name}
              disabled={editing !== "new"}
              onChange={(e) => setName(e.target.value)}
            />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Input
                type="number"
                min={1}
                label={t("plans.maxWindows")}
                placeholder={t("plans.unlimited")}
                value={maxWindows}
                onChange={(e) => setMaxWindows(e.target.value)}
              />
              <Input
                type="number"
                min={1}
                label={t("plans.maxPredictions")}
                placeholder={t("plans.unlimited")}
                value={maxPredictions}
                onChange={(e) => setMaxPredictions(e.target.value)}
              />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Input
                type="number"
                min={0}
                label={t("plans.maxCandidateVcpu")}
                placeholder={t("plans.unlimited")}
                value={maxVcpu}
                onChange={(e) => setMaxVcpu(e.target.value)}
              />
              <Input
                type="number"
                min={1}
                label={t("plans.maxMatrixCells")}
                placeholder={t("plans.unlimited")}
                value={maxMatrixCells}
                onChange={(e) => setMaxMatrixCells(e.target.value)}
              />
            </div>
            <Picker
              title={t("plans.replayEnabled")}
              value={replayEnabled ? "yes" : "no"}
              disabled={busy}
              onChange={(val) => setReplayEnabled(val === "yes")}
              options={[
                { value: "yes", title: t("plans.yes") },
                { value: "no", title: t("plans.no") },
              ]}
            />
            <Picker
              title={t("plans.liveEnabled")}
              value={liveEnabled ? "yes" : "no"}
              disabled={busy}
              onChange={(val) => setLiveEnabled(val === "yes")}
              options={[
                { value: "yes", title: t("plans.yes") },
                { value: "no", title: t("plans.no") },
              ]}
            />
            <Picker
              title={t("plans.candidateEnabled")}
              value={candidateEnabled ? "yes" : "no"}
              disabled={busy}
              onChange={(val) => setCandidateEnabled(val === "yes")}
              options={[
                { value: "yes", title: t("plans.yes") },
                { value: "no", title: t("plans.no") },
              ]}
            />
            {editing !== "new" &&
              editing &&
              ((editing.replay_enabled && !replayEnabled) ||
                (editing.live_ct_enabled && !liveEnabled) ||
                (editing.candidate_enabled && !candidateEnabled)) && (
                <Callout
                  variant="warning"
                  title={t("plans.revocationWarning")}
                />
              )}
          </form>
        </BaseDialog>
      )}

      <Table
        data={query.data ?? []}
        getRowId={(row) => String(row.id)}
        emptyMessage={t("plans.empty")}
        columns={[
          { header: t("plans.name"), accessorKey: "name" },
          {
            header: t("plans.replayEnabled"),
            cell: ({ row: { original } }) => (
              <Badge variant={original.replay_enabled ? "success" : "neutral"}>
                {original.replay_enabled
                  ? t("plans.enabled")
                  : t("plans.disabled")}
              </Badge>
            ),
          },
          {
            header: t("plans.liveEnabled"),
            cell: ({ row: { original } }) => (
              <Badge variant={original.live_ct_enabled ? "success" : "neutral"}>
                {original.live_ct_enabled
                  ? t("plans.enabled")
                  : t("plans.disabled")}
              </Badge>
            ),
          },
          {
            header: t("plans.candidateEnabled"),
            cell: ({ row: { original } }) => (
              <Badge
                variant={original.candidate_enabled ? "success" : "neutral"}
              >
                {original.candidate_enabled
                  ? t("plans.enabled")
                  : t("plans.disabled")}
              </Badge>
            ),
          },
          {
            header: t("plans.maxWindows"),
            accessorFn: (row) =>
              row.max_windows != null
                ? String(row.max_windows)
                : t("plans.unlimited"),
          },
          {
            header: t("plans.maxPredictions"),
            accessorFn: (row) =>
              row.max_predictions != null
                ? String(row.max_predictions)
                : t("plans.unlimited"),
          },
          {
            header: t("plans.maxCandidateVcpu"),
            accessorFn: (row) =>
              row.max_candidate_vcpu_seconds != null
                ? String(row.max_candidate_vcpu_seconds)
                : t("plans.unlimited"),
          },
          {
            header: t("plans.maxMatrixCells"),
            accessorFn: (row) =>
              row.max_matrix_cells != null
                ? String(row.max_matrix_cells)
                : t("plans.unlimited"),
          },
          {
            header: t("plans.assignedAccounts"),
            accessorFn: (row) => String(row.assigned_accounts),
          },
          {
            header: tCommon("fields.actions"),
            id: "actions",
            enableSorting: false,
            cell: ({ row: { original } }) => (
              <Button
                size="icon"
                variant="ghost"
                icon={<PenLine className="h-4 w-4" />}
                title={t("plans.editPlan")}
                aria-label={t("plans.editPlan")}
                onClick={() => openEdit(original)}
              />
            ),
          },
        ]}
      />
    </div>
  );
}
