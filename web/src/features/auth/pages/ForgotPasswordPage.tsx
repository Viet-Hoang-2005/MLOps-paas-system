import {
  forgotPasswordOTP,
  resetForgottenPassword,
  verifyForgotPasswordOTP,
} from "@/features/auth/api/authApi";
import { AuthCard } from "@/features/auth/components/AuthCard";
import { OtpVerificationStep } from "@/features/auth/components/OtpVerificationStep";
import { useForm } from "@/features/auth/hooks/useForm";
import { getApiErrorMessage } from "@/shared/api/errors";
import { clearAuthSession } from "@/shared/api/authSession";
import { Back } from "@/shared/components/ui/Back";
import { Stack } from "@/shared/components/layout/Stack";
import { Button } from "@/shared/components/ui/Button";
import { Input, InputPassword } from "@/shared/components/ui/Input";
import { toast } from "@/shared/lib/toastStore";
import { LockKeyhole, Mail } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

type ForgotPasswordStep = "email" | "otp" | "reset";

interface ForgotPasswordResetStepProps {
  email: string;
  resetToken: string;
  onBack: () => void;
}

function ForgotPasswordResetStep({
  email,
  resetToken,
  onBack,
}: ForgotPasswordResetStepProps) {
  const { t } = useTranslation("auth");
  const navigate = useNavigate();

  const { values, errors, loading, updateField, handleSubmit } = useForm(
    { password: "", confirmPassword: "" },
    {
      password: (value: string) =>
        !value
          ? t("profile.passwordRequired")
          : value.length < 8
            ? t("profile.passwordLength")
            : undefined,
      confirmPassword: (value: string, all: Record<string, string>) =>
        value !== all.password ? t("profile.mismatch") : undefined,
    },
  );

  const onSubmit = handleSubmit(async (formValues) => {
    try {
      await resetForgottenPassword(resetToken, formValues.password);
      clearAuthSession();
      toast.success(t("recovery.resetSuccess"));
      navigate("/login", { replace: true });
    } catch (error) {
      toast.error(getApiErrorMessage(error, t("recovery.resetFailed")));
    }
  });

  return (
    <Stack gap="page" className="mx-auto w-full max-w-sm">
      <div className="flex justify-start">
        <Back onBack={onBack} title={t("recovery.startOver")} />
      </div>

      <Stack gap="section" className="items-center text-center">
        <div className="flex items-center justify-center rounded-surface">
          <LockKeyhole className="h-8 w-8 text-color-foreground" />
        </div>
        <Stack gap="inline">
          <h2 className="text-style-page-title font-bold text-color-foreground">
            {t("recovery.newTitle")}
          </h2>
          <p className="text-style-body text-color-muted-foreground">
            {t("recovery.newDescription", { email })}
          </p>
        </Stack>
      </Stack>

      <Stack gap="section">
        <InputPassword
          id="input-reset-password"
          name="new-password"
          autoComplete="new-password"
          label={t("recovery.newPassword")}
          placeholder={t("recovery.passwordPlaceholder")}
          value={values.password}
          error={errors.password}
          onChange={(event) => updateField("password", event.target.value)}
        />
        <InputPassword
          id="input-confirm-reset-password"
          name="confirm-password"
          autoComplete="new-password"
          label={t("recovery.confirmPassword")}
          placeholder={t("recovery.confirmPlaceholder")}
          value={values.confirmPassword}
          error={errors.confirmPassword}
          onChange={(event) =>
            updateField("confirmPassword", event.target.value)
          }
          onKeyDown={(event) => event.key === "Enter" && void onSubmit()}
        />
        <Button
          id="btn-reset-password"
          variant="primary"
          fullWidth
          loading={loading}
          onClick={onSubmit}
        >
          {t("recovery.reset")}
        </Button>
      </Stack>
    </Stack>
  );
}

export default function ForgotPasswordPage() {
  const { t } = useTranslation("auth");
  const [step, setStep] = useState<ForgotPasswordStep>("email");
  const [email, setEmail] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSendOTP = async () => {
    if (!email) {
      toast.warning(t("signup.emailRequired"));
      return;
    }
    setLoading(true);
    try {
      const response = await forgotPasswordOTP(email);
      toast.success(t("signup.otpSent"));
      setEmail(response.email || email.trim().toLowerCase());
      setStep("otp");
    } catch (error) {
      toast.error(getApiErrorMessage(error, t("recovery.sendFailed")));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthCard>
      {step === "email" && (
        <Stack gap="page" className="mx-auto w-full max-w-sm">
          {/* Back to Login */}
          <div className="flex justify-start">
            <Back
              to="/login"
              title={t("recovery.backToSignIn")}
            />
          </div>

          {/* Icon */}
          <Stack gap="section" className="items-center text-center">
            <div className="flex items-center justify-center rounded-surface">
              <Mail className="h-8 w-8 text-color-foreground" />
            </div>
            <Stack gap="inline">
              <h2 className="text-style-page-title font-bold text-color-foreground">
                {t("recovery.title")}
              </h2>
              <p className="text-style-body text-color-muted-foreground">
                {t("recovery.description")}
              </p>
            </Stack>
          </Stack>

          <Stack gap="section">
            <Input
              id="input-forgot-email"
              name="email"
              autoComplete="email"
              label={t("login.email")}
              type="email"
              placeholder={t("login.emailPlaceholder")}
              icon={<Mail className="h-4 w-4" />}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void handleSendOTP()}
            />
            <Button
              id="btn-send-otp"
              variant="primary"
              fullWidth
              loading={loading}
              onClick={() => void handleSendOTP()}
            >
              {t("recovery.send")}
            </Button>
          </Stack>
        </Stack>
      )}

      {step === "otp" && (
        <OtpVerificationStep
          email={email}
          verifyButtonId="btn-verify-reset-otp"
          onVerify={async (code) => {
            const response = await verifyForgotPasswordOTP(email, code);
            toast.success(t("recovery.verified"));
            setResetToken(response.reset_token);
            setStep("reset");
          }}
          onResend={async () => {
            await forgotPasswordOTP(email);
          }}
          onBack={() => setStep("email")}
        />
      )}

      {step === "reset" && (
        <ForgotPasswordResetStep
          email={email}
          resetToken={resetToken}
          onBack={() => setStep("email")}
        />
      )}
    </AuthCard>
  );
}
