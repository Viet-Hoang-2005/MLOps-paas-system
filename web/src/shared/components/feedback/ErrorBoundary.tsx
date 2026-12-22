import { AlertTriangle, RefreshCw } from "lucide-react";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/shared/components/ui/Button";

type ErrorBoundaryProps = {
  children: ReactNode;
};

type ErrorBoundaryState = {
  hasError: boolean;
};

function ErrorFallback() {
  const { t } = useTranslation("common");
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-page text-center text-color-foreground">
      <section className="flex max-w-md flex-col items-center gap-section rounded-surface border border-border bg-surface p-relaxed shadow-overlay">
        <span className="flex h-12 w-12 items-center justify-center rounded-surface bg-danger-subtle text-color-danger">
          <AlertTriangle className="h-6 w-6" />
        </span>
        <div className="flex flex-col gap-inline">
          <h1 className="text-style-section-title font-bold text-color-foreground">
            {t("errors.title")}
          </h1>
          <p className="text-style-body text-color-muted-foreground">
            {t("errors.description")}
          </p>
        </div>
        <Button
          icon={<RefreshCw className="h-4 w-4" />}
          onClick={() => window.location.reload()}
        >
          {t("errors.reload")}
        </Button>
      </section>
    </main>
  );
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("Unhandled application error", error, errorInfo);
  }

  render() {
    if (!this.state.hasError) return this.props.children;

    return <ErrorFallback />;
  }
}
