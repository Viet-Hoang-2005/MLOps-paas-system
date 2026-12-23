import { lazy, Suspense, type ReactNode } from "react";
import type { EditorProps } from "@monaco-editor/react";
import { Code } from "lucide-react";
import { Loading } from "@/shared/components/feedback/Loading";
import { Skeleton } from "@/shared/components/feedback/Skeleton";
import { ViewerHeader, type ViewerActionItem } from "./ViewerHeader";
import { cn } from "@/shared/lib/cn";

const MonacoEditor = lazy(() =>
  import("@monaco-editor/react").then((module) => ({ default: module.Editor })),
);

export type CodeViewerActionItem = ViewerActionItem;

export interface CodeViewerProps extends EditorProps {
  title?: ReactNode;
  icon?: ReactNode;
  badge?: ReactNode;
  actions?: ReactNode;
  actionButtons?: readonly CodeViewerActionItem[];
  containerClassName?: string;
  headerClassName?: string;
  loading?: boolean;
  loadingText?: ReactNode;
}

export function CodeViewer({
  title,
  icon,
  badge,
  actions,
  actionButtons,
  containerClassName,
  headerClassName,
  loading = false,
  loadingText,
  height,
  ...editorProps
}: CodeViewerProps) {
  const content = loading ? (
    <div className="flex h-full min-h-40 flex-1 items-center justify-center p-6">
      <Loading text={typeof loadingText === "string" ? loadingText : undefined} />
    </div>
  ) : (
    <Suspense
      fallback={
        <div className="flex flex-col gap-group p-section">
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-64 w-full" />
        </div>
      }
    >
      <MonacoEditor
        height={height ?? (title ? "100%" : undefined)}
        {...editorProps}
      />
    </Suspense>
  );

  if (!title) {
    return content;
  }

  return (
    <div
      className={cn(
        "flex h-full min-h-0 w-full flex-col overflow-hidden rounded-surface border border-border bg-surface",
        containerClassName,
      )}
    >
      <ViewerHeader
        title={title}
        icon={icon ?? <Code className="h-4 w-4 shrink-0 text-color-primary" />}
        badge={badge}
        actions={actions}
        actionButtons={actionButtons}
        className={headerClassName}
      />
      <div className="min-h-0 flex-1">{content}</div>
    </div>
  );
}

export default CodeViewer;
