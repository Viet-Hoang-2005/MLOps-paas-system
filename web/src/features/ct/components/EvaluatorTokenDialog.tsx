import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ctApi } from "@/features/ct/api/ctApi";
import type { EvaluatorToken } from "@/features/ct/types";
import { getApiErrorMessage } from "@/shared/api/errors";
import BaseDialog from "@/shared/components/BaseDialog";
import { Button } from "@/shared/components/Button";
import { Callout } from "@/shared/components/Callout";
import { formatDateTime } from "@/shared/i18n/formatters";
import { toast } from "@/shared/lib/toastStore";

export function EvaluatorTokenDialog({
  projectId,
  id,
  canIssue,
  onClose,
  onCloseAutoFocus,
}: {
  projectId: string;
  id: string;
  canIssue: boolean;
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const { t, i18n } = useTranslation("ct");
  const { t: common } = useTranslation("common");
  const [result, setResult] = useState<EvaluatorToken>();
  const [error, setError] = useState<string>();
  const [issuing, setIssuing] = useState(false);
  const inFlight = useRef(false);

  async function issue() {
    if (inFlight.current) return;
    inFlight.current = true;
    setIssuing(true);
    setError(undefined);
    try {
      setResult(await ctApi.evaluatorToken(projectId, id));
    } catch (error) {
      setError(getApiErrorMessage(error, t("labels.tokenFailed")));
    } finally {
      inFlight.current = false;
      setIssuing(false);
    }
  }

  async function copy(token: string) {
    try {
      await navigator.clipboard.writeText(token);
      toast.success(t("labels.tokenCopied"));
    } catch {
      toast.error(t("labels.copyFailed"));
    }
  }

  return (
    <BaseDialog
      title={t("labels.tokenTitle")}
      description={t(result ? "labels.tokenOnce" : "labels.tokenWarning")}
      onClose={onClose}
      onCloseAutoFocus={onCloseAutoFocus}
      disabled={issuing}
    >
      <div className="space-y-4">
        {error && <Callout variant="danger" description={error} />}
        {result && (
          <>
            <code className="block break-all rounded-surface border border-border bg-surface-muted p-3 text-style-code-sm text-color-foreground">
              {result.token}
            </code>
            <p className="text-style-body text-color-muted-foreground">
              {t("labels.tokenExpiry", {
                time: formatDateTime(result.expires_at, i18n.language),
              })}
            </p>
          </>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={issuing}>
            {common("actions.close")}
          </Button>
          {result ? (
            <Button onClick={() => void copy(result.token)}>
              {common("actions.copy")}
            </Button>
          ) : (
            <Button
              onClick={() => void issue()}
              loading={issuing}
              disabled={!canIssue}
            >
              {t("labels.issueToken")}
            </Button>
          )}
        </div>
      </div>
    </BaseDialog>
  );
}
