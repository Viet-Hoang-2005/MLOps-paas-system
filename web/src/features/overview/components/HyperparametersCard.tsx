import { Badge } from "@/shared/components/Badge";
import { Button } from "@/shared/components/Button";
import { Title } from "@/shared/components/Title";
import { FileCode, SlidersHorizontal, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  AttributeDropzoneCard,
  AttributeMissingVersionCard,
} from "./AttributeEmptyStateCards";

export interface HyperparametersCardProps {
  params?: Record<string, unknown> | null;
  summarySources?: Record<string, string>;
  filename?: string;
  projectId: string;
  versionId?: string;
  isPreview?: boolean;
  onRequestRemove?: () => void;
  onRefresh?: () => void;
  className?: string;
}

export function HyperparametersCard({
  params,
  summarySources,
  filename,
  projectId,
  versionId,
  isPreview = false,
  onRequestRemove,
  onRefresh,
  className = "",
}: HyperparametersCardProps) {
  const { t } = useTranslation("overview");
  const hasParams = Boolean(params && Object.keys(params).length > 0);

  if (!hasParams) {
    if (isPreview) {
      return (
        <AttributeDropzoneCard
          kind="params"
          accept=".json"
          title={t("modelAttributes.paramsTitle", { ns: "common" })}
          hint={t("modelAttributes.paramsHint", { ns: "common" })}
          icon={<SlidersHorizontal className="h-5 w-5 text-color-primary" />}
          projectId={projectId}
          onSuccess={onRefresh ?? (() => {})}
          className={className}
        />
      );
    }
    return (
      <AttributeMissingVersionCard
        title={t("modelAttributes.paramsTitle", { ns: "common" })}
        hint={t("workflow.missingAttributeInVersionHint")}
        icon={<SlidersHorizontal className="h-5 w-5 text-color-primary" />}
        projectId={projectId}
        versionId={versionId}
        className={className}
      />
    );
  }

  return (
    <section
      className={`rounded-surface border border-border bg-surface p-6 flex flex-col justify-between ${className}`}
    >
      <div>
        <Title
          icon={<SlidersHorizontal className="h-5 w-5 text-color-primary" />}
          title={t("modelAttributes.paramsTitle", { ns: "common" })}
          className="mb-6"
          action={
            filename || (isPreview && onRequestRemove) ? (
              <div className="flex items-center gap-2">
                {filename && (
                  <Badge
                    variant="neutral"
                    className="font-mono text-style-caption text-color-muted-foreground"
                  >
                    <FileCode className="h-3.5 w-3.5" />
                    <span>{filename}</span>
                  </Badge>
                )}
                {isPreview && onRequestRemove && (
                  <Button
                    size="icon"
                    border={false}
                    variant="secondary"
                    icon={<Trash2 className="h-4 w-4" />}
                    onClick={onRequestRemove}
                    title={t("workflow.removeHyperparameters")}
                    aria-label={t("workflow.removeHyperparameters")}
                  ></Button>
                )}
              </div>
            ) : undefined
          }
        />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {Object.entries(params!).map(([key, val]) => (
            <div
              key={key}
              className="rounded-surface border border-border bg-muted p-3"
            >
              <div
                className="truncate text-style-caption text-color-muted-foreground"
                title={key}
              >
                {key}
              </div>
              {summarySources?.[key] && (
                <div className="text-style-caption text-color-muted-foreground">
                  {t(`workflow.${summarySources[key]}Source`)}
                </div>
              )}
              <div
                className="mt-1 truncate font-mono text-style-body text-color-foreground"
                title={String(val)}
              >
                {typeof val === "object" ? JSON.stringify(val) : String(val)}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

export default HyperparametersCard;
