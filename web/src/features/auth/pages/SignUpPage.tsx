import {
  completeRegistration,
  requestOTP,
  verifyOTP,
} from "@/features/auth/api/authApi";
import { AuthCard } from "@/features/auth/components/AuthCard";
import { OAuthButton } from "@/features/auth/components/OAuthButton";
import { OtpVerificationStep } from "@/features/auth/components/OtpVerificationStep";
import { useAuth } from "@/features/auth/hooks/useAuth";
import { useForm } from "@/features/auth/hooks/useForm";
import { startGitHubOAuth } from "@/features/auth/lib/oauth";
import { getApiErrorMessage } from "@/shared/api/errors";
import { Avatar } from "@/shared/components/ui/Avatar";
import { AvatarDialog } from "@/shared/components/dialogs/AvatarDialog";
import { Back } from "@/shared/components/ui/Back";
import { Stack } from "@/shared/components/layout/Stack";
import { Button } from "@/shared/components/ui/Button";
import { CropDialog } from "@/shared/components/dialogs/CropDialog";
import { Divider } from "@/shared/components/ui/Divider";
import { Input, InputPassword } from "@/shared/components/ui/Input";
import { toast } from "@/shared/lib/toastStore";
import { useGoogleLogin } from "@react-oauth/google";
import { Camera, Lock, LockKeyhole, Mail, User, UserPlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

type SignUpStep = "email" | "otp" | "profile";
type AvatarModalState = "closed" | "options";

interface SignUpProfileStepProps {
  email: string;
  registrationToken: string;
  onBack: () => void;
}

function SignUpProfileStep({
  email,
  registrationToken,
  onBack,
}: SignUpProfileStepProps) {
  const { t } = useTranslation("auth");
  const { saveAuthTokens } = useAuth();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState("");
  const [cropImage, setCropImage] = useState("");
  const [avatarModal, setAvatarModal] = useState<AvatarModalState>("closed");

  const { values, errors, loading, updateField, handleSubmit } = useForm(
    { full_name: "", password: "", confirmPassword: "" },
    {
      full_name: (value: string) =>
        !value ? t("profile.fullNameRequired") : undefined,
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

  useEffect(() => {
    return () => {
      if (avatarPreview) URL.revokeObjectURL(avatarPreview);
      if (cropImage) URL.revokeObjectURL(cropImage);
    };
  }, [avatarPreview, cropImage]);

  const handleAvatarSelection = (file?: File) => {
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      toast.warning(t("profile.imageOnly"));
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      toast.warning(t("profile.imageSize"));
      return;
    }

    if (cropImage) URL.revokeObjectURL(cropImage);
    const nextCropImage = URL.createObjectURL(file);
    setAvatarModal("closed");
    setCropImage(nextCropImage);
  };

  const closeCropModal = () => {
    if (cropImage) URL.revokeObjectURL(cropImage);
    setCropImage("");
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const confirmAvatarCrop = (croppedFile: File) => {
    if (avatarPreview) URL.revokeObjectURL(avatarPreview);
    setAvatarFile(croppedFile);
    setAvatarPreview(URL.createObjectURL(croppedFile));
    closeCropModal();
  };

  const openAvatarModal = () => {
    setAvatarModal("options");
  };

  const openAvatarPicker = () => {
    fileInputRef.current?.click();
  };

  const removeAvatar = () => {
    if (avatarPreview) URL.revokeObjectURL(avatarPreview);
    setAvatarFile(null);
    setAvatarPreview("");
    setAvatarModal("closed");
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const onSubmit = handleSubmit(async (v) => {
    try {
      const response = await completeRegistration({
        registration_token: registrationToken,
        full_name: v.full_name,
        password: v.password,
        avatar: avatarFile,
      });
      toast.success(t("profile.success"));
      saveAuthTokens(response.access, "/dashboard", response.tenant_id);
    } catch (error) {
      toast.error(getApiErrorMessage(error, t("profile.failed")));
    }
  });

  return (
    <Stack gap="page" className="mx-auto w-full max-w-sm">
      <div className="flex justify-start">
        <Back onBack={onBack} title={t("profile.back")} />
      </div>

      <Stack gap="tight">
        <h2 className="text-style-page-title font-bold text-color-foreground">
          {t("profile.title")}
        </h2>
        <p className="text-style-body text-color-muted-foreground">
          {t("profile.registering", { email })}
        </p>
      </Stack>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
        className="flex flex-col gap-section"
      >
        <button
          type="button"
          onClick={openAvatarModal}
          aria-label={t("profile.setAvatar")}
          title={t("profile.setAvatar")}
          className="flex w-full items-center justify-between gap-section rounded-control border border-border bg-surface px-4 py-3 text-left transition-colors hover:border-primary focus:border-primary focus:outline-none"
        >
          <div className="flex items-center gap-group">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-color-muted-foreground">
              {avatarPreview ? (
                <Avatar
                  src={avatarPreview}
                  alt={t("profile.avatarPreview")}
                  className="h-full w-full"
                />
              ) : (
                <Camera className="h-5 w-5" />
              )}
            </div>
            <div>
              <p className="text-style-body-strong text-color-foreground">
                {t("profile.avatar")}
              </p>
              <p className="text-style-caption text-color-muted-foreground">
                {t("profile.avatarDescription")}
              </p>
            </div>
          </div>
        </button>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(event) => handleAvatarSelection(event.target.files?.[0])}
        />

        <Input
          id="input-fullname"
          name="full_name"
          autoComplete="name"
          label={t("profile.fullName")}
          placeholder={t("profile.fullNamePlaceholder")}
          icon={<User className="h-4 w-4" />}
          value={values.full_name}
          error={errors.full_name}
          onChange={(e) => updateField("full_name", e.target.value)}
        />
        <InputPassword
          id="input-new-password"
          name="new-password"
          autoComplete="new-password"
          label={t("profile.password")}
          placeholder={t("profile.passwordPlaceholder")}
          icon={<Lock className="h-4 w-4" />}
          value={values.password}
          error={errors.password}
          onChange={(e) => updateField("password", e.target.value)}
        />
        <InputPassword
          id="input-confirm-password"
          name="confirm-password"
          autoComplete="new-password"
          label={t("profile.confirm")}
          placeholder={t("profile.confirmPlaceholder")}
          icon={<LockKeyhole className="h-4 w-4" />}
          value={values.confirmPassword}
          error={errors.confirmPassword}
          onChange={(e) => updateField("confirmPassword", e.target.value)}
        />

        <Button
          id="btn-create-account"
          type="submit"
          variant="primary"
          fullWidth
          loading={loading}
        >
          {t("profile.submit")}
        </Button>
      </form>

      <AvatarDialog
        open={avatarModal === "options"}
        avatarPreview={avatarPreview}
        onClose={() => setAvatarModal("closed")}
        onRemove={removeAvatar}
        onChange={openAvatarPicker}
      />

      <CropDialog
        imageSrc={cropImage}
        onClose={closeCropModal}
        onConfirm={confirmAvatarCrop}
        onError={() => toast.error(t("profile.cropFailed"))}
      />
    </Stack>
  );
}

export default function SignUpPage() {
  const { t } = useTranslation("auth");
  const { loginWithGoogle } = useAuth();
  const [step, setStep] = useState<SignUpStep>("email");
  const [email, setEmail] = useState("");
  const [registrationToken, setRegistrationToken] = useState("");
  const [loading, setLoading] = useState(false);
  const googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID || "";
  const openGoogleLogin = useGoogleLogin({
    scope: "openid email profile",
    onSuccess: (tokenResponse) => {
      void loginWithGoogle(tokenResponse.access_token);
    },
    onError: () => toast.error(t("signup.googleFailed")),
  });

  const handleGoogleSignUp = () => {
    if (!googleClientId) {
      toast.error(t("login.googleMissing"));
      return;
    }
    openGoogleLogin();
  };

  const handleRequestOTP = async () => {
    if (!email) {
      toast.warning(t("signup.emailRequired"));
      return;
    }

    setLoading(true);
    try {
      await requestOTP({ email });
      toast.success(t("signup.otpSent"));
      setStep("otp");
    } catch (error) {
      toast.error(getApiErrorMessage(error, t("signup.otpFailed")));
    } finally {
      setLoading(false);
    }
  };

  const handleGitHubSignUp = () => {
    try {
      startGitHubOAuth();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t("login.githubMissing"),
      );
    }
  };

  return (
    <AuthCard>
      {step === "email" && (
        <Stack gap="page">
          <Stack gap="inline" className="items-center text-center">
            <div className="flex items-center justify-center rounded-surface">
              <UserPlus className="h-8 w-8 text-color-foreground" />
            </div>
            <Stack gap="tight">
              <h2 className="text-style-page-title font-bold text-color-foreground">
                {t("signup.title")}
              </h2>
              <p className="text-style-body text-color-muted-foreground">
                {t("signup.description")}
              </p>
            </Stack>
          </Stack>

          <div className="flex gap-group">
            <OAuthButton
              provider="google"
              label={t("login.google")}
              id="btn-google-signup"
              onClick={handleGoogleSignUp}
            />
            <OAuthButton
              provider="github"
              label={t("login.github")}
              id="btn-github-signup"
              onClick={handleGitHubSignUp}
            />
          </div>

          <Divider label={t("signup.divider")} />

          <Stack gap="section">
            <Input
              id="input-signup-email"
              name="email"
              autoComplete="email"
              label={t("login.email")}
              type="email"
              placeholder={t("login.emailPlaceholder")}
              icon={<Mail className="w-4 h-4" />}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void handleRequestOTP()}
            />

            <Button
              id="btn-signup"
              variant="primary"
              fullWidth
              loading={loading}
              onClick={() => void handleRequestOTP()}
            >
              {t("signup.submit")}
            </Button>
          </Stack>

          <p className="text-center text-style-body text-color-muted-foreground">
            {t("signup.hasAccount")}{" "}
            <Link
              to="/login"
              className="font-semibold text-color-foreground underline hover:text-color-primary-hover"
            >
              {t("signup.signIn")}
            </Link>
          </p>
        </Stack>
      )}

      {step === "otp" && (
        <OtpVerificationStep
          email={email}
          verifyButtonId="btn-verify-otp"
          onVerify={async (code) => {
            const response = await verifyOTP({ email, otp_code: code });
            toast.success(t("otp.verified"));
            setRegistrationToken(response.registration_token);
            setStep("profile");
          }}
          onResend={async () => {
            await requestOTP({ email });
          }}
          onBack={() => setStep("email")}
        />
      )}

      {step === "profile" && (
        <SignUpProfileStep
          email={email}
          registrationToken={registrationToken}
          onBack={() => setStep("email")}
        />
      )}
    </AuthCard>
  );
}
