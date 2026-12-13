import { getFileLanguage } from "@/features/training/lib/workspaceFiles";
import { useTheme } from "@/app/theme/useTheme";
import { CodeViewer } from "@/shared/components/viewers/CodeViewer";
import { DataViewer } from "@/shared/components/viewers/DataViewer";
import { MarkdownPreview } from "@/shared/components/viewers/MarkdownPreview";

export interface FileViewerProps {
  path: string;
  content: string;
  readOnly?: boolean;
  showMarkdownPreview?: boolean;
  onChange?: (value: string) => void;
  className?: string;
  notice?: string;
}

export function FileViewer({
  path,
  content,
  readOnly = false,
  showMarkdownPreview = false,
  onChange,
  className,
  notice,
}: FileViewerProps) {
  const { resolvedTheme } = useTheme();
  const lower = path.toLowerCase();

  if (/\.(png|jpe?g)$/i.test(path))
    return (
      <img
        src={content || undefined}
        alt={path}
        className="max-h-full max-w-full object-contain"
      />
    );
  if (lower.endsWith(".csv")) {
    return (
      <div className={className || "flex h-full w-full flex-1 min-h-0 flex-col overflow-hidden"}>
        {notice && (
          <p className="shrink-0 px-3 py-2 text-style-caption text-color-muted-foreground">{notice}</p>
        )}
        <div className="min-h-0 flex-1 overflow-hidden">
          <DataViewer
            initialCsvText={content}
            onChange={onChange}
            readOnly={readOnly}
          />
        </div>
      </div>
    );
  }

  if (lower.endsWith(".md") && showMarkdownPreview) {
    return (
      <div className={className || "custom-scrollbar h-full w-full flex-1 min-h-0 overflow-auto p-4"}>
        <MarkdownPreview content={content} />
      </div>
    );
  }

  return (
    <div className={className || "h-full w-full flex-1 min-h-100"}>
      <CodeViewer
        height="100%"
        path={path}
        language={getFileLanguage(path)}
        theme={resolvedTheme === "dark" ? "vs-dark" : "vs"}
        value={content}
        onChange={onChange ? (val) => onChange(val ?? "") : undefined}
        options={{
          readOnly,
          minimap: { enabled: false },
          wordWrap: "on",
          scrollBeyondLastLine: false,
          automaticLayout: true,
        }}
      />
    </div>
  );
}
