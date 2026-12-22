import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ctApi } from "@/features/ct/api/ctApi";
import type { EvaluatorToken } from "@/features/ct/types";
import { getApiErrorMessage } from "@/shared/api/errors";
import { BaseDialog } from "@/shared/components/dialogs/BaseDialog";
import { Button } from "@/shared/components/ui/Button";
import { CopyButton } from "@/shared/components/ui/CopyButton";
import { Callout } from "@/shared/components/feedback/Callout";
import { formatDateTime } from "@/shared/i18n/formatters";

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

  return (
    <BaseDialog
      title={t("labels.tokenTitle")}
      description={t(result ? "labels.tokenOnce" : "labels.tokenWarning")}
      onClose={onClose}
      onCloseAutoFocus={onCloseAutoFocus}
      disabled={issuing}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={issuing}>
            {common("actions.close")}
          </Button>
          {result ? (
            <CopyButton
              variant="primary"
              size="lg"
              value={result.token}
              label={common("actions.copy")}
              toastMessage={t("labels.tokenCopied")}
              errorToastMessage={t("labels.copyFailed")}
            />
          ) : (
            <Button
              onClick={() => void issue()}
              loading={issuing}
              disabled={!canIssue}
            >
              {t("labels.issueToken")}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-section">
        {error && <Callout variant="danger" description={error} />}
        {!result && !error && (
          <p className="text-style-body text-color-muted-foreground">
            {t("ui.tokenIntro")}
          </p>
        )}
        {result && (
          <>
            <code className="block break-all rounded-surface border border-border bg-muted p-3 font-mono text-style-code-sm text-color-foreground">
              {result.token}
            </code>
            <p className="text-style-body text-color-muted-foreground">
              {t("labels.tokenExpiry", {
                time: formatDateTime(result.expires_at, i18n.language),
              })}
            </p>
          </>
        )}
      </div>
    </BaseDialog>
  );
}
