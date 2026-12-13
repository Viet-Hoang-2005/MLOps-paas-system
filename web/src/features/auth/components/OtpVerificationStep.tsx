import { Mail } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useCountdown } from "@/features/auth/hooks/useCountdown";
import { getApiErrorMessage } from "@/shared/api/errors";
import { Back } from "@/shared/components/ui/Back";
import { Button } from "@/shared/components/ui/Button";
import { OTPInput } from "@/shared/components/ui/OTPInput";
import { toast } from "@/shared/lib/toastStore";

export interface OtpVerificationStepProps {
  email: string;
  verifyButtonId: string;
  onVerify: (otp: string) => Promise<void>;
  onResend: () => Promise<void>;
  onBack: () => void;
}

export function OtpVerificationStep({
  email,
  verifyButtonId,
  onVerify,
  onResend,
  onBack,
}: OtpVerificationStepProps) {
  const { t } = useTranslation("auth");
  const { seconds, isRunning, reset: resetCountdown } = useCountdown(60);
  const [loading, setLoading] = useState(false);
  const [otpValue, setOtpValue] = useState("");

  const handleVerify = async (otp?: string) => {
    const code = otp || otpValue;
    if (code.length !== 6) {
      toast.warning(t("otp.invalid"));
      return;
    }
    setLoading(true);
    try {
      await onVerify(code);
    } catch (error) {
      toast.error(getApiErrorMessage(error, t("otp.expired")));
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    try {
      await onResend();
      toast.success(t("otp.resent"));
      resetCountdown();
    } catch (error) {
      toast.error(getApiErrorMessage(error, t("otp.resendFailed")));
    }
  };

  const handleOTPComplete = (otp: string) => {
    setOtpValue(otp);
    void handleVerify(otp);
  };

  return (
    <div className="mx-auto flex w-full max-w-sm flex-col gap-8 text-center">
      <div className="flex justify-start">
        <Back onBack={onBack} title={t("otp.back")} />
      </div>

      <div className="flex flex-col items-center justify-center gap-3">
        <Mail className="h-8 w-8 text-color-foreground" />
        <h2 className="text-style-page-title font-bold text-color-foreground">
          {t("otp.title")}
        </h2>
        <p className="text-style-body text-color-muted-foreground">
          {t("otp.description", { email })}
        </p>
      </div>

      <OTPInput onComplete={handleOTPComplete} disabled={loading} />

      <Button
        id={verifyButtonId}
        variant="primary"
        fullWidth
        loading={loading}
        onClick={() => void handleVerify()}
      >
        {t("otp.verify")}
      </Button>

      <p className="text-style-body text-color-muted-foreground">
        {t("otp.missing")}{" "}
        {isRunning ? (
          <span className="font-semibold text-color-muted-foreground">
            {t("otp.resendIn", { seconds })}
          </span>
        ) : (
          <Button
            variant="link"
            size="inline"
            onClick={() => void handleResend()}
            className="font-semibold text-color-foreground hover:text-color-primary-hover"
          >
            {t("otp.resend")}
          </Button>
        )}
      </p>
    </div>
  );
}
