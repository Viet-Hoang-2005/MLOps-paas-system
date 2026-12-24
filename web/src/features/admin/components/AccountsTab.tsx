import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import { adminApi } from "@/features/admin/api/adminApi";
import { adminQueryKeys } from "@/features/admin/queryKeys";
import {
  managedPermissionKeys,
  type AdminAccount,
  type ManagedPermissionKey,
} from "@/features/admin/types";
import { getApiErrorMessage } from "@/shared/api/errors";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { Callout } from "@/shared/components/feedback/Callout";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { Checkbox } from "@/shared/components/ui/Checkbox";
import { Search } from "@/shared/components/ui/Search";
import { Select } from "@/shared/components/ui/Select";

export function AccountsTab() {
  const { t } = useTranslation("admin");
  const client = useQueryClient();
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [draftPerms, setDraftPerms] = useState<
    Record<string, Record<ManagedPermissionKey, boolean>>
  >({});
  const [pendingConfirm, setPendingConfirm] = useState<AdminAccount | null>(
    null,
  );

  const plansQuery = useQuery({
    queryKey: adminQueryKeys.plans(),
    queryFn: ({ signal }) => adminApi.plans(signal),
  });
  const accountsQuery = useQuery({
    queryKey: adminQueryKeys.accounts(search.trim()),
    queryFn: ({ signal }) => adminApi.accounts(search.trim(), signal),
  });

  function permsFor(account: AdminAccount) {
    return draftPerms[account.id] ?? account.permissions;
  }

  function togglePerm(
    account: AdminAccount,
    key: ManagedPermissionKey,
    checked: boolean,
  ) {
    setDraftPerms((prev) => ({
      ...prev,
      [account.id]: {
        ...(prev[account.id] ?? account.permissions),
        [key]: checked,
      },
    }));
  }

  async function assignPlan(accountId: string, rawValue: string) {
    setBusyId(accountId);
    setError("");
    setNotice("");
    try {
      const planId = rawValue === "__default__" ? null : Number(rawValue);
      await adminApi.assignPlan(accountId, planId);
      setNotice(t("accounts.saved"));
      await Promise.all([
        client.invalidateQueries({
          queryKey: adminQueryKeys.accounts(search.trim()),
        }),
        client.invalidateQueries({ queryKey: adminQueryKeys.plans() }),
        client.invalidateQueries({ queryKey: ctQueryKeys.all }),
      ]);
    } catch (failure) {
      setError(getApiErrorMessage(failure, t("error")));
    } finally {
      setBusyId(null);
    }
  }

  function permissionDiff(account: AdminAccount) {
    const next = permsFor(account);
    const granted: ManagedPermissionKey[] = [];
    const revoked: ManagedPermissionKey[] = [];
    for (const key of managedPermissionKeys) {
      if (!account.permissions[key] && next[key]) granted.push(key);
      if (account.permissions[key] && !next[key]) revoked.push(key);
    }
    return { granted, revoked };
  }

  async function savePermissions(account: AdminAccount) {
    setBusyId(account.id);
    setError("");
    setNotice("");
    try {
      await adminApi.updatePermissions(account.id, permsFor(account));
      setDraftPerms((prev) => {
        const next = { ...prev };
        delete next[account.id];
        return next;
      });
      setNotice(t("accounts.saved"));
      await Promise.all([
        client.invalidateQueries({
          queryKey: adminQueryKeys.accounts(search.trim()),
        }),
        client.invalidateQueries({ queryKey: ctQueryKeys.all }),
      ]);
    } catch (failure) {
      setError(getApiErrorMessage(failure, t("error")));
    } finally {
      setBusyId(null);
    }
  }

  const planOptions = [
    { value: "__default__", label: t("accounts.defaultPlan") },
    ...(plansQuery.data ?? []).map((p) => ({
      value: String(p.id),
      label: p.name,
    })),
  ];

  return (
    <div className="flex flex-col gap-section">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-style-section-title">{t("accounts.title")}</h3>
        <Search
          wrapperClassName="w-full max-w-xs"
          placeholder={t("accounts.searchPlaceholder")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onClear={() => setSearch("")}
        />
      </div>

      {error && <Callout variant="danger" title={error} />}
      {notice && <Callout variant="success" title={notice} />}

      {accountsQuery.isPending ? (
        <Loading className="min-h-40" />
      ) : !(accountsQuery.data ?? []).length ? (
        <Placeholder title={t("accounts.empty")} />
      ) : (
        <div className="flex flex-col gap-group">
          {(accountsQuery.data ?? []).map((account) => {
            const plan = plansQuery.data?.find((item) =>
              account.plan_id == null
                ? item.name === account.plan_name
                : item.id === account.plan_id,
            );
            const currentPerms = permsFor(account);
            const dirty = Boolean(draftPerms[account.id]);
            const busy = busyId === account.id;
            return (
              <Card key={account.id} className="flex flex-col gap-group p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-col gap-inline">
                    <div className="flex items-center gap-2">
                      <p className="text-style-heading">{account.email}</p>
                      {account.is_staff && (
                        <Badge variant="info">{t("accounts.staffBadge")}</Badge>
                      )}
                    </div>
                    <p className="text-style-body text-color-muted-foreground">
                      {account.full_name || account.email} ·{" "}
                      {t("accounts.projects")}: {account.project_count}
                    </p>
                  </div>
                  <div className="w-56">
                    <Select
                      size="sm"
                      value={
                        account.plan_id != null
                          ? String(account.plan_id)
                          : "__default__"
                      }
                      disabled={busy}
                      onChange={(val) => void assignPlan(account.id, val)}
                      options={planOptions}
                    />
                  </div>
                </div>
                {plan && (
                  <div
                    className="flex flex-wrap items-center gap-2"
                    aria-label={t("accounts.planCapabilities")}
                  >
                    {(
                      [
                        ["liveEnabled", plan.live_ct_enabled],
                        ["replayEnabled", plan.replay_enabled],
                        ["candidateEnabled", plan.candidate_enabled],
                      ] as const
                    ).map(([label, enabled]) => (
                      <Badge
                        key={label}
                        variant={enabled ? "success" : "neutral"}
                      >
                        {t(`plans.${label}`)} ·{" "}
                        {t(enabled ? "plans.enabled" : "plans.disabled")}
                      </Badge>
                    ))}
                  </div>
                )}
                <div className="grid gap-2 border-t border-border pt-3 sm:grid-cols-2 lg:grid-cols-3">
                  {managedPermissionKeys.map((permKey) => (
                    <Checkbox
                      key={permKey}
                      checked={currentPerms[permKey]}
                      disabled={busy}
                      onCheckedChange={(checked) =>
                        togglePerm(account, permKey, checked)
                      }
                      label={t(`accounts.permLabels.${permKey}`)}
                    />
                  ))}
                </div>
                {dirty && (
                  <div className="flex justify-end">
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={busy}
                      onClick={() => setPendingConfirm(account)}
                    >
                      {t("accounts.savePermissions")}
                    </Button>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {pendingConfirm &&
        (() => {
          const diff = permissionDiff(pendingConfirm);
          return (
            <ConfirmDialog
              open
              title={t("accounts.confirmPermTitle")}
              description={
                <div className="flex flex-col gap-group">
                  <p>
                    {t("accounts.confirmPermDescription", {
                      email: pendingConfirm.email,
                    })}
                  </p>
                  {diff.granted.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {diff.granted.map((key) => (
                        <Badge key={key} variant="success">
                          {`+ ${t("accounts.permGrant")}: ${t(`accounts.permLabels.${key}`)}`}
                        </Badge>
                      ))}
                    </div>
                  )}
                  {diff.revoked.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {diff.revoked.map((key) => (
                        <Badge key={key} variant="danger">
                          {`- ${t("accounts.permRevoke")}: ${t(`accounts.permLabels.${key}`)}`}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
              }
              confirmText={t("accounts.confirmPermAction")}
              loading={busyId === pendingConfirm.id}
              onConfirm={() => {
                const target = pendingConfirm;
                setPendingConfirm(null);
                void savePermissions(target);
              }}
              onCancel={() => setPendingConfirm(null)}
            />
          );
        })()}
    </div>
  );
}
