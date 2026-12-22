import MLlifeLogo from "@/assets/icons/MLlife.png";
import { AuthCard } from "@/features/auth/components/AuthCard";
import { Divider } from "@/shared/components/ui/Divider";
import { Stack } from "@/shared/components/layout/Stack";
import { OAuthButton } from "@/features/auth/components/OAuthButton";
import { useAuth } from "@/features/auth/hooks/useAuth";
import { useForm } from "@/features/auth/hooks/useForm";
import { startGitHubOAuth } from "@/features/auth/lib/oauth";
import { Button } from "@/shared/components/ui/Button";
import { Input, InputPassword } from "@/shared/components/ui/Input";
import { toast } from "@/shared/lib/toastStore";
import { useGoogleLogin } from "@react-oauth/google";
import { LockKeyhole, Mail } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

export default function LoginPage() {
  const { t } = useTranslation("auth");
  const { login, loginWithGoogle, loading } = useAuth();
  const { values, updateField } = useForm({ email: "", password: "" });
  const googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID || "";
  const openGoogleLogin = useGoogleLogin({
    scope: "openid email profile",
    onSuccess: (tokenResponse) => {
      void loginWithGoogle(tokenResponse.access_token);
    },
    onError: () => toast.error(t("login.googleFailed")),
  });

  const handleGoogleLogin = () => {
    if (!googleClientId) {
      toast.error(t("login.googleMissing"));
      return;
    }
    openGoogleLogin();
  };

  const handleGitHubLogin = () => {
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
      <Stack gap="page">
        <Stack gap="inline" className="items-center text-center">
          <div className="flex items-center justify-center rounded-surface">
            <img src={MLlifeLogo} alt="MLlife" className="w-8 h-8" />
          </div>
          <Stack gap="tight">
            <h2 className="text-style-page-title font-bold text-color-foreground">
              {t("login.title")}
            </h2>
            <p className="text-style-body text-color-muted-foreground">
              {t("login.description")}
            </p>
          </Stack>
        </Stack>

        <div className="flex gap-group">
          <OAuthButton
            provider="google"
            label={t("login.google")}
            id="btn-google-login"
            onClick={handleGoogleLogin}
          />
          <OAuthButton
            provider="github"
            label={t("login.github")}
            id="btn-github-login"
            onClick={handleGitHubLogin}
          />
        </div>

        <Divider label={t("login.divider")} />

        <form
          onSubmit={(e) => {
            e.preventDefault();
            login(values);
          }}
          className="flex flex-col gap-section"
        >
          <Input
            id="input-email"
            name="email"
            autoComplete="email"
            label={t("login.email")}
            type="email"
            placeholder={t("login.emailPlaceholder")}
            icon={<Mail className="w-4 h-4" />}
            value={values.email}
            onChange={(e) => updateField("email", e.target.value)}
          />

          <InputPassword
            id="input-password"
            name="password"
            autoComplete="current-password"
            label={t("login.password")}
            placeholder={t("login.passwordPlaceholder")}
            icon={<LockKeyhole className="w-4 h-4" />}
            value={values.password}
            onChange={(e) => updateField("password", e.target.value)}
          />

          <div className="flex justify-end">
            <Link
              to="/forgot-password"
              className="text-style-caption-strong text-color-foreground underline hover:text-color-primary-hover"
            >
              {t("login.forgotPassword")}
            </Link>
          </div>

          <Button
            id="btn-login"
            type="submit"
            variant="primary"
            fullWidth
            loading={loading}
          >
            {t("login.submit")}
          </Button>
        </form>

        <p className="text-center text-style-body text-color-muted-foreground">
          {t("login.noAccount")}{" "}
          <Link
            to="/signup"
            className="font-semibold text-color-foreground underline hover:text-color-primary-hover"
          >
            {t("login.signUp")}
          </Link>
        </p>
      </Stack>
    </AuthCard>
  );
}
