import type { ReactNode } from "react";
import { CopyButton } from "@/shared/components/ui/CopyButton";
import { cn } from "@/shared/lib/cn";

export interface CodeBlockProps {
  children: ReactNode;
  copyValue?: string;
  copyToastMessage?: string;
  copyLabel?: string;
  tone?: "muted" | "terminal";
  className?: string;
  preClassName?: string;
}

export function CodeBlock({
  children,
  copyValue,
  copyToastMessage,
  copyLabel,
  tone = "muted",
  className,
  preClassName,
}: CodeBlockProps) {
  const isTerminal = tone === "terminal";

  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-surface border",
        isTerminal
          ? "border-terminal-border bg-terminal text-color-terminal-foreground"
          : "border-border bg-muted text-color-foreground",
        className,
      )}
    >
      <pre
        className={cn(
          "custom-scrollbar max-h-80 overflow-auto p-4 font-mono text-style-code-sm",
          copyValue && "pr-12",
          preClassName,
        )}
      >
        {children}
      </pre>
      {copyValue !== undefined && (
        <CopyButton
          value={copyValue}
          toastMessage={copyToastMessage}
          title={copyLabel}
          aria-label={copyLabel}
          variant="ghost"
          size="icon"
          className={cn(
            "absolute right-2.5 top-2.5 h-8 w-8",
            isTerminal &&
              "bg-terminal-header text-color-terminal-muted hover:bg-terminal-border hover:text-color-terminal-foreground",
          )}
        />
      )}
    </div>
  );
}
