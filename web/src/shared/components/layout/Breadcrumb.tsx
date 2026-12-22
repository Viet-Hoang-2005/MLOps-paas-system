import { cn } from "@/shared/lib/cn";
import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

export interface BreadcrumbItem {
  label: string;
  to?: string;
}

export interface BreadcrumbProps {
  items: BreadcrumbItem[];
  className?: string;
  ariaLabel?: string;
}

export function Breadcrumb({ items, className, ariaLabel }: BreadcrumbProps) {
  const { t } = useTranslation("common");
  if (items.length === 0) return null;

  return (
    <nav
      aria-label={ariaLabel ?? t("navigation.breadcrumb")}
      className={cn("min-w-0", className)}
    >
      <ol className="flex flex-wrap items-center gap-1.5 text-style-caption text-color-muted-foreground">
        {items.map((item, index) => {
          const isLast = index === items.length - 1;
          return (
            <li
              key={`${item.label}-${index}`}
              className="flex min-w-0 items-center gap-1.5"
            >
              {index > 0 && (
                <ChevronRight
                  className="h-3.5 w-3.5 shrink-0 text-color-muted-foreground"
                  aria-hidden="true"
                />
              )}
              {item.to && !isLast ? (
                <Link
                  to={item.to}
                  title={item.label}
                  className="max-w-48 truncate rounded-compact transition-colors hover:text-color-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {item.label}
                </Link>
              ) : (
                <span
                  title={item.label}
                  aria-current={isLast ? "page" : undefined}
                  className={cn(
                    "max-w-56 truncate",
                    isLast && "font-medium text-color-foreground",
                  )}
                >
                  {item.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
