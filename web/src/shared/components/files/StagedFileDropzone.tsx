import { Upload } from "lucide-react";
import { Button } from "@/shared/components/ui/Button";
import { FileDropzone } from "@/shared/components/files/FileDropzone";
import { formatBytes } from "@/shared/i18n/formatters";
import { cn } from "@/shared/lib/cn";

export interface StagedFileDropzoneProps {
  accept: string;
  title: string;
  subtitle: string;
  hint?: string;
  stagedFile: File | null;
  onSelectFile: (file: File | null) => void;
  onClearFile: () => void;
  onUpload: () => void;
  uploading?: boolean;
  disabled?: boolean;
  clearLabel: string;
  uploadLabel: string;
  removeTitle?: string;
  dropzoneClassName?: string;
  stagedBarClassName?: string;
  className?: string;
}

export function StagedFileDropzone({
  accept,
  title,
  subtitle,
  hint,
  stagedFile,
  onSelectFile,
  onClearFile,
  onUpload,
  uploading = false,
  disabled = false,
  clearLabel,
  uploadLabel,
  removeTitle,
  dropzoneClassName,
  stagedBarClassName,
  className,
}: StagedFileDropzoneProps) {
  const isDisabled = disabled || uploading;

  return (
    <div className={cn("flex flex-col gap-3", className)}>
      <FileDropzone
        accept={accept}
        title={stagedFile ? stagedFile.name : title}
        subtitle={subtitle}
        hint={hint}
        hasFile={Boolean(stagedFile)}
        disabled={isDisabled}
        removeTitle={removeTitle}
        onChange={onSelectFile}
        onRemove={onClearFile}
        className={dropzoneClassName}
      />

      {stagedFile && (
        <div
          className={cn(
            "flex shrink-0 items-center justify-between gap-3 rounded-surface border border-border bg-muted p-3",
            stagedBarClassName,
          )}
        >
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate font-mono text-style-body-strong text-color-foreground">
              {stagedFile.name}
            </span>
            <span className="text-style-caption text-color-muted-foreground">
              {formatBytes(stagedFile.size)}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={uploading}
              onClick={onClearFile}
            >
              {clearLabel}
            </Button>
            <Button
              size="sm"
              variant="primary"
              icon={<Upload className="h-3.5 w-3.5" />}
              loading={uploading}
              disabled={disabled}
              onClick={onUpload}
            >
              {uploadLabel}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
