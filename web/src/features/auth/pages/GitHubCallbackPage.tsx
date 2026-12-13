import { useAuth } from "@/features/auth/hooks/useAuth";
import { getGitHubOAuthConfig } from "@/features/auth/lib/oauth";
import { Loading } from "@/shared/components/feedback/Loading";
import { toast } from "@/shared/lib/toastStore";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";

export default function GitHubCallbackPage() {
  const { t } = useTranslation("auth");
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { loginWithGitHubCode } = useAuth();
  const hasHandledCallback = useRef(false);

  useEffect(() => {
    if (hasHandledCallback.current) {
      return;
    }
    hasHandledCallback.current = true;

    const code = searchParams.get("code");
    const returnedState = searchParams.get("state");
    const expectedState = localStorage.getItem("github_oauth_state");

    localStorage.removeItem("github_oauth_state");

    if (!code) {
      toast.error(t("github.missingCode"));
      navigate("/login", { replace: true });
      return;
    }

    if (!returnedState || !expectedState || returnedState !== expectedState) {
      toast.error(t("github.invalidState"));
      navigate("/login", { replace: true });
      return;
    }

    const { redirectUri } = getGitHubOAuthConfig();
    void loginWithGitHubCode(code, redirectUri);
  }, [loginWithGitHubCode, navigate, searchParams, t]);

  return (
    <Loading
      size="lg"
      text={t("github.completing")}
      className="min-h-screen bg-background"
    />
  );
}
