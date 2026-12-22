import { Fragment, type ComponentType } from "react";
import { useTranslation } from "react-i18next";
import { NavLink } from "react-router-dom";
import { cn } from "@/shared/lib/cn";

export type PageTab = {
  label: string;
  icon?: ComponentType<{ className?: string }>;
  to?: string;
  onClick?: () => void;
  isActive?: boolean;
  className?: string;
};

export type PageTabsProps = {
  tabs: PageTab[];
  className?: string;
  tabClassName?: string;
  bordered?: boolean;
};

export function PageTabs({
  tabs,
  className,
  tabClassName,
  bordered = false,
}: PageTabsProps) {
  const { t } = useTranslation("common");
  const nav = (
    <nav
      className={cn("-mb-px w-full overflow-x-auto md:w-auto", className)}
      aria-label={t("accessibility.pageSections")}
    >
      <div className="flex min-w-max items-center gap-2">
        {tabs.map((tab, idx) => {
          const Icon = tab.icon;
          const key = tab.to || tab.label + idx;

          return (
            <Fragment key={key}>
              {idx > 0 && (
                <span
                  aria-hidden="true"
                  className="h-4 w-px shrink-0 bg-border"
                />
              )}
              {tab.to ? (
                <NavLink
                  to={tab.to}
                  onClick={(e) => {
                    (e.currentTarget as HTMLElement).blur();
                    tab.onClick?.();
                  }}
                  className={({ isActive }) =>
                    cn(
                      "inline-flex h-10 items-center justify-center gap-2 border-b-2 px-3 text-style-body-strong transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                      isActive
                        ? "border-primary text-color-primary"
                        : "border-transparent text-color-muted-foreground hover:border-border hover:text-color-foreground",
                      tabClassName,
                      tab.className,
                    )
                  }
                >
                  {Icon && (
                    <Icon className="h-4 w-4 shrink-0 -translate-y-0.5" />
                  )}
                  <span className="whitespace-nowrap">{tab.label}</span>
                </NavLink>
              ) : (
                <button
                  type="button"
                  aria-current={tab.isActive ? "page" : undefined}
                  onClick={tab.onClick}
                  className={cn(
                    "inline-flex h-10 items-center justify-center gap-2 border-b-2 px-3 text-style-body-strong transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    tab.isActive
                      ? "border-primary text-color-primary"
                      : "border-transparent text-color-muted-foreground hover:border-border hover:text-color-foreground",
                    tabClassName,
                    tab.className,
                  )}
                >
                  {Icon && (
                    <Icon className="h-4 w-4 shrink-0 -translate-y-0.5" />
                  )}
                  <span className="whitespace-nowrap">{tab.label}</span>
                </button>
              )}
            </Fragment>
          );
        })}
      </div>
    </nav>
  );

  if (bordered) {
    return <div className="w-fit max-w-full border-b border-border">{nav}</div>;
  }

  return nav;
}
