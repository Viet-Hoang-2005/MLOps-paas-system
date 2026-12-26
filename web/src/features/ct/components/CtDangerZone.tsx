import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Trash2 } from "lucide-react";
import { ctApi } from "@/features/ct/api/ctApi";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import { getApiErrorMessage } from "@/shared/api/errors";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { Callout } from "@/shared/components/feedback/Callout";
import { DangerZone } from "@/shared/components/layout/DangerZone";
import { Stack } from "@/shared/components/layout/Stack";
import { Button } from "@/shared/components/ui/Button";
import { toast } from "@/shared/lib/toastStore";

export function CtDangerZone({
  projectId,
  onDeleted,
}: {
  projectId: string;
  onDeleted: () => void;
}) {
  const { t } = useTranslation("ct");
  const queryClient = useQueryClient();
  const [confirmOpen, setConfirmOpen] = useState(false);

  const reset = useMutation({
    mutationFn: () => ctApi.reset(projectId),
    onSuccess: async () => {
      setConfirmOpen(false);
      await queryClient.invalidateQueries({
        queryKey: ctQueryKeys.project(projectId),
      });
      toast.success(t("danger.success"));
      onDeleted();
    },
    onError: (error) => {
      setConfirmOpen(false);
      toast.error(getApiErrorMessage(error, t("danger.error")));
    },
  });

  return (
    <Stack>
      <DangerZone
        title={t("danger.title")}
        description={t("danger.description")}
        action={
          <Button
            type="button"
            variant="danger"
            size="md"
            icon={<Trash2 className="h-4 w-4" />}
            loading={reset.isPending}
            onClick={() => setConfirmOpen(true)}
          >
            {t("danger.action")}
          </Button>
        }
      />

      {reset.isError && (
        <Callout
          variant="danger"
          description={getApiErrorMessage(reset.error, t("danger.error"))}
        />
      )}

      <ConfirmDialog
        open={confirmOpen}
        title={t("danger.confirmTitle")}
        description={t("danger.confirmDescription")}
        confirmText={t("danger.confirmAction")}
        tone="danger"
        loading={reset.isPending}
        onConfirm={() => reset.mutate()}
        onCancel={() => {
          if (!reset.isPending) setConfirmOpen(false);
        }}
      />
    </Stack>
  );
}
