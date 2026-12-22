import { Back } from "@/shared/components/ui/Back";
import { Breadcrumb, type BreadcrumbItem } from "./Breadcrumb";
import { PageTabs } from "./PageTabs";
import React from "react";

export interface PageHeaderProps {
  title: string;
  description?: string;
  breadcrumbs?: BreadcrumbItem[];
  back?: boolean;
  showBack?: boolean;
  onBack?: () => void;
  backLink?: {
    to?: string;
    label?: string;
  };
  tabs?: React.ComponentProps<typeof PageTabs>["tabs"];
  children?: React.ReactNode;
  actions?: React.ReactNode;
}

export function PageHeader({
  title,
  description,
  breadcrumbs,
  back = false,
  showBack,
  onBack,
  backLink,
  tabs,
  children,
  actions,
}: PageHeaderProps) {
  const hasBack = back || (showBack ?? false) || Boolean(backLink);

  return (
    <header
      className={`flex min-h-10 flex-col gap-3 border-b border-border ${!tabs ? "pb-3" : ""}`}
    >
      {breadcrumbs && breadcrumbs.length > 0 && (
        <Breadcrumb items={breadcrumbs} />
      )}
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div className={`min-w-0 space-y-1 ${tabs ? "mb-2" : ""}`}>
          <div className="flex items-center gap-1">
            {hasBack && (
              <Back
                onBack={onBack}
                to={backLink?.to}
                aria-label={backLink?.label}
              />
            )}
            <h1 className="text-style-page-title text-color-foreground">
              {title}
            </h1>
          </div>
          {description && (
            <p className="text-style-body text-color-muted-foreground">
              {description}
            </p>
          )}
        </div>

        {tabs && <PageTabs tabs={tabs} />}
        {children && !tabs && <div>{children}</div>}
        {actions && <div className="shrink-0">{actions}</div>}
      </div>
    </header>
  );
}
