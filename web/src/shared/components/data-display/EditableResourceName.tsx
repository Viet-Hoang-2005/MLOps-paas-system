import * as Popover from "@radix-ui/react-popover";
import { Check, Loader2, Pencil, RotateCcw, X } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { getApiErrorMessage } from "@/shared/api/errors";
import { Button } from "@/shared/components/ui/Button";
import { Input } from "@/shared/components/ui/Input";
import { cn } from "@/shared/lib/cn";
import {
  DISPLAY_NAME_MAX_LENGTH,
  validateDisplayNameInput,
} from "@/shared/lib/resourceName";

export interface EditableResourceNameProps {
  name: string;
  isDefaultName: boolean;
  editable?: boolean;
  isPending?: boolean;
  to?: string;
  onNavigate?: () => void;
  mode?: "inline" | "popover";
  className?: string;
  textClassName?: string;
  onSave: (displayName: string | null) => Promise<unknown>;
}

export function EditableResourceName({
  name,
  isDefaultName,
  editable = true,
  isPending = false,
  to,
  onNavigate,
  mode = "inline",
  className,
  textClassName,
  onSave,
}: EditableResourceNameProps) {
  const { t } = useTranslation("common");
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const busy = isPending || submitting;

  useEffect(() => {
    if (!isEditing) return;
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isEditing]);

  function stopEvent(event: MouseEvent) {
    event.stopPropagation();
  }

  function startEditing(event: MouseEvent) {
    event.stopPropagation();
    if (!editable || busy) return;
    setDraft(name);
    setError("");
    setIsEditing(true);
  }

  function closeEditor(restoreFocus = true) {
    setIsEditing(false);
    setError("");
    if (restoreFocus) {
      window.requestAnimationFrame(() => {
        containerRef.current
          ?.querySelector<HTMLButtonElement>("button")
          ?.focus();
      });
    }
  }

  async function commit(nextValue: string | null) {
    if (busy) return;
    if (nextValue !== null) {
      const code = validateDisplayNameInput(nextValue);
      if (code === "empty") {
        setError(t("resourceName.emptyError"));
        return;
      }
      if (code === "tooLong") {
        setError(
          t("resourceName.maxLengthError", { max: DISPLAY_NAME_MAX_LENGTH }),
        );
        return;
      }
      if (code === "controlChars") {
        setError(t("resourceName.controlCharError"));
        return;
      }
    }

    const payload = nextValue === null ? null : nextValue.trim();
    setSubmitting(true);
    setError("");
    try {
      await onSave(payload);
      closeEditor(true);
    } catch (failure) {
      setError(getApiErrorMessage(failure, t("resourceName.saveFailed")));
    } finally {
      setSubmitting(false);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      void commit(draft);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (!busy) closeEditor(true);
    }
  }

  const editorContent = (
    <div
      className="flex min-w-0 flex-col gap-tight"
      onClick={stopEvent}
    >
      <div className="flex min-w-0 items-center gap-tight">
        <Input
          ref={inputRef}
          size="sm"
          value={draft}
          disabled={busy}
          maxLength={DISPLAY_NAME_MAX_LENGTH + 16}
          aria-label={t("resourceName.placeholder")}
          aria-invalid={Boolean(error)}
          placeholder={t("resourceName.placeholder")}
          className="min-w-44"
          onKeyDown={handleKeyDown}
          onChange={(event) => {
            setDraft(event.target.value);
            if (error) setError("");
          }}
        />
        <Button
          type="button"
          size="icon"
          variant="ghost"
          disabled={busy}
          aria-label={t("resourceName.save")}
          title={t("resourceName.save")}
          className="h-8 w-8 shrink-0"
          onClick={(event) => {
            event.stopPropagation();
            void commit(draft);
          }}
        >
          {busy ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Check className="h-4 w-4" aria-hidden="true" />
          )}
        </Button>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          disabled={busy}
          aria-label={t("resourceName.cancel")}
          title={t("resourceName.cancel")}
          className="h-8 w-8 shrink-0"
          onClick={(event) => {
            event.stopPropagation();
            closeEditor(true);
          }}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
        {!isDefaultName && (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            disabled={busy}
            aria-label={t("resourceName.resetDefault")}
            title={t("resourceName.resetDefault")}
            className="h-8 w-8 shrink-0"
            onClick={(event) => {
              event.stopPropagation();
              void commit(null);
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        )}
      </div>
      {error && (
        <p
          role="alert"
          className="text-style-caption text-color-danger"
        >
          {error}
        </p>
      )}
    </div>
  );

  if (mode === "inline" && isEditing) {
    return (
      <div className={cn("inline-flex min-w-0 max-w-full", className)}>
        {editorContent}
      </div>
    );
  }

  const labelNode = to ? (
    <Link
      to={to}
      title={name}
      onClick={onNavigate}
      className={cn(
        "min-w-0 truncate rounded-compact text-style-body-strong text-color-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        textClassName,
      )}
    >
      {name}
    </Link>
  ) : (
    <span
      title={name}
      className={cn(
        "min-w-0 truncate text-style-body-strong text-color-foreground",
        textClassName,
      )}
    >
      {name}
    </span>
  );

  const editButton = editable ? (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      disabled={busy}
      aria-label={t("resourceName.rename")}
      title={t("resourceName.rename")}
      className="h-7 w-7 shrink-0"
      onClick={startEditing}
    >
      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
    </Button>
  ) : null;

  if (mode === "popover" && editable) {
    return (
      <div
        ref={containerRef}
        className={cn("inline-flex min-w-0 max-w-full items-center gap-tight", className)}
      >
        {labelNode}
        <Popover.Root
          open={isEditing}
          onOpenChange={(open) => {
            if (!open && !busy) closeEditor(false);
          }}
        >
          <Popover.Trigger asChild>{editButton}</Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              align="start"
              sideOffset={6}
              className="z-50 rounded-surface border border-border bg-surface p-3 shadow-card"
              onClick={stopEvent}
            >
              {editorContent}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={cn("inline-flex min-w-0 max-w-full items-center gap-tight", className)}
    >
      {labelNode}
      {editButton}
    </div>
  );
}
