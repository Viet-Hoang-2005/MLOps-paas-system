import { Clipboard } from "lucide-react";
import { useTranslation } from "react-i18next";
import { BaseDialog } from "@/shared/components/dialogs/BaseDialog";
import { Button } from "@/shared/components/ui/Button";
import { Callout } from "@/shared/components/feedback/Callout";

interface ApiKeyDialogProps {
  title: string;
  description: string;
  apiKey: string;
  onClose: () => void;
  onCopy: () => void;
}

export function ApiKeyDialog({
  title,
  description,
  apiKey,
  onClose,
  onCopy,
}: ApiKeyDialogProps) {
  const { t } = useTranslation("apiKeys");

  return (
    <BaseDialog
      title={title}
      onClose={onClose}
      className="w-[min(92vw,36rem)]"
      footer={<Button onClick={onClose}>{t("dialog.done")}</Button>}
    >
      <Callout variant="warning" description={description} />
      <div className="mt-4 rounded-surface border border-border bg-muted p-3">
        <p className="mb-2 text-style-overline uppercase text-color-muted-foreground">
          {t("dialog.label")}
        </p>
        <div className="flex items-center gap-2">
          <code className="min-w-0 flex-1 break-all rounded-compact bg-surface px-3 py-2 text-style-body-lg text-color-foreground">
            {apiKey}
          </code>
          <Button
            size="icon"
            variant="secondary"
            onClick={onCopy}
            icon={<Clipboard className="h-4 w-4" />}
            title={t("dialog.copy")}
            aria-label={t("dialog.copy")}
          />
        </div>
      </div>
    </BaseDialog>
  );
}
