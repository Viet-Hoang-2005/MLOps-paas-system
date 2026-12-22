import { useQuery } from "@tanstack/react-query";
import { routes } from "@/app/router/paths";
import { useAuth } from "@/features/auth/hooks/useAuth";
import { useBenchmarks } from "@/features/experiments/hooks/useBenchmarks";
import { useReplays } from "@/features/experiments/hooks/useReplays";
import { useModelSelection } from "@/features/projects/hooks/useModelSelection";
import { getProfile } from "@/features/settings/api/profileApi";
import { settingsQueryKeys } from "@/features/settings/queryKeys";
import { Button } from "@/shared/components/ui/Button";
import { Select } from "@/shared/components/ui/Select";
import { cn } from "@/shared/lib/cn";
import {
  Bell,
  Bot,
  Box,
  BrainCircuit,
  ChevronDown,
  FlaskConical,
  GitBranch,
  Home,
  KeyRound,
  LineChart,
  LogOut,
  Menu,
  RefreshCw,
  Settings,
  Settings2,
  Shield,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { NavLink, useLocation } from "react-router-dom";

interface DashboardSidebarProps {
  collapsed: boolean;
  mobileOpen: boolean;
  onToggle: () => void;
  onCloseMobile: () => void;
}

interface SidebarNavItem {
  key: string;
  to: string;
  icon: typeof Home;
  section?: string;
  match?: string;
  iconClassName?: string;
}

const projectSectionItems = [
  { key: "home", section: "overview", icon: Home },
  { key: "deployment", section: "deployment", icon: Box },
  { key: "modelEvolution", section: "evolution", icon: GitBranch },
  { key: "driftMonitoring", section: "monitoring", icon: LineChart },
  { key: "continuousTraining", section: "ct", icon: RefreshCw },
  { key: "projectSettings", section: "settings", icon: Settings2 },
] as const;

const accountItems: SidebarNavItem[] = [
  {
    key: "notification",
    to: routes.notifications,
    icon: Bell,
    match: routes.notifications,
  },
  {
    key: "apiKeys",
    to: routes.apiKeys,
    icon: KeyRound,
    match: routes.apiKeys,
  },
  {
    key: "setting",
    to: routes.profile,
    icon: Settings,
    match: "/dashboard/settings",
  },
];

const adminItems: SidebarNavItem[] = [
  {
    key: "admin",
    to: routes.admin,
    icon: Shield,
    match: routes.admin,
  },
];

export default function Sidebar({
  collapsed,
  mobileOpen,
  onToggle,
  onCloseMobile,
}: DashboardSidebarProps) {
  const location = useLocation();
  const { logout } = useAuth();
  const { t } = useTranslation("common");
  const { models, selectedModel, selectModel, loading } = useModelSelection();
  const [projectGroupOpen, setProjectGroupOpen] = useState(true);
  const [accountGroupOpen, setAccountGroupOpen] = useState(true);
  const [adminGroupOpen, setAdminGroupOpen] = useState(true);
  const [narrowExpanded, setNarrowExpanded] = useState(false);
  const [prevPathname, setPrevPathname] = useState(location.pathname);

  if (prevPathname !== location.pathname) {
    setPrevPathname(location.pathname);
    setNarrowExpanded(false);
  }

  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth >= 1280) {
        setNarrowExpanded(false);
      }
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const handleToggle = () => {
    if (typeof window !== "undefined" && window.innerWidth < 1280) {
      setNarrowExpanded((prev) => !prev);
    } else {
      onToggle();
    }
  };

  const handleCloseAll = () => {
    onCloseMobile();
    setNarrowExpanded(false);
  };

  const { isSuccess: canViewReports } = useBenchmarks();
  const { isSuccess: canReplay } = useReplays();
  const { data: profile } = useQuery({
    queryKey: settingsQueryKeys.profile(),
    queryFn: getProfile,
    staleTime: 60_000,
    retry: false,
  });

  const workspaceItems: SidebarNavItem[] = [
    {
      key: "management",
      to: routes.projects,
      icon: Bot,
      match: routes.projects,
      iconClassName: "-translate-y-0.5",
    },
    {
      key: "modelTraining",
      to: routes.training,
      icon: BrainCircuit,
      section: "training",
    },
    ...(canViewReports || canReplay
      ? [
          {
            key: "experiments",
            to: routes.experiments,
            icon: FlaskConical,
            match: routes.experiments,
          },
        ]
      : []),
  ];

  const modelItems: SidebarNavItem[] = projectSectionItems.map((item) => ({
    ...item,
    to: selectedModel
      ? `/dashboard/projects/${encodeURIComponent(selectedModel.id)}/${item.section}`
      : `/dashboard/${item.section}`,
  }));

  const isStaff = Boolean(profile?.is_staff);

  const isItemActive = (item: SidebarNavItem) => {
    if (item.key === "management") {
      return (
        location.pathname === routes.projects ||
        location.pathname === routes.newProject
      );
    }
    if (item.section) {
      if (item.section === "settings") {
        return /^\/dashboard\/projects\/[^/]+\/settings(?:\/|$)/.test(
          location.pathname,
        );
      }
      const regex = new RegExp(
        `^/dashboard/(?:projects/[^/]+/)?${item.section}(?:/|$)`,
      );
      return regex.test(location.pathname);
    }
    if (item.match) {
      return (
        location.pathname === item.match ||
        location.pathname.startsWith(item.match)
      );
    }
    return false;
  };

  const itemClass = (active: boolean) =>
    cn(
      "group flex h-10 items-center gap-3 rounded-compact px-3 text-style-body-strong transition-colors focus-visible:ring-2 focus-visible:ring-ring",
      active
        ? "bg-primary text-color-primary-foreground"
        : "text-color-muted-foreground hover:bg-muted hover:text-color-foreground",
      narrowExpanded ? "md:justify-start md:px-3" : "md:justify-center md:px-0",
      collapsed ? "xl:justify-center xl:px-0" : "xl:justify-start xl:px-3",
    );

  const labelClass = cn(
    "truncate",
    narrowExpanded ? "md:block" : "md:hidden",
    collapsed ? "xl:hidden" : "xl:block",
  );

  const expandedContentClass = cn(
    narrowExpanded ? "md:block" : "md:hidden",
    collapsed ? "xl:hidden" : "xl:block",
  );

  const renderItem = (item: SidebarNavItem) => {
    const Icon = item.icon;
    const active = isItemActive(item);
    return (
      <NavLink
        key={item.key}
        to={item.to}
        onClick={handleCloseAll}
        className={itemClass(active)}
        title={
          !narrowExpanded || collapsed ? t(`navigation.${item.key}`) : undefined
        }
      >
        <Icon className={cn("h-5 w-5 shrink-0", item.iconClassName)} />
        <span className={labelClass}>{t(`navigation.${item.key}`)}</span>
      </NavLink>
    );
  };

  const renderGroupHeader = (
    label: string,
    open: boolean,
    onToggleGroup: () => void,
  ) => (
    <div
      className={cn(
        "-mx-3 flex items-center justify-between border-b border-border transition-all",
        narrowExpanded
          ? "md:mt-3 md:mb-2 md:h-9 md:cursor-pointer md:select-none md:px-3"
          : "md:my-2 md:h-0 md:px-0",
        collapsed
          ? "xl:my-2 xl:h-0 xl:px-0"
          : "xl:mt-3 xl:mb-2 xl:h-9 xl:cursor-pointer xl:select-none xl:px-3",
      )}
      onClick={() => {
        if (narrowExpanded || !collapsed) {
          onToggleGroup();
        }
      }}
    >
      <span
        className={cn(
          "text-style-overline uppercase text-color-muted-foreground transition-colors",
          expandedContentClass,
        )}
      >
        {label}
      </span>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onToggleGroup();
        }}
        className={cn(
          "h-7 w-7 items-center justify-center rounded-compact text-color-muted-foreground transition-colors hover:bg-muted hover:text-color-foreground",
          narrowExpanded ? "md:flex" : "md:hidden",
          collapsed ? "xl:hidden" : "xl:flex",
        )}
        aria-label={
          open ? t("actions.collapseGroup") : t("actions.expandGroup")
        }
      >
        <ChevronDown
          className={cn(
            "h-4 w-4 transition-transform duration-200",
            !open && "-rotate-90",
          )}
        />
      </button>
    </div>
  );

  const isGroupVisible = (open: boolean) =>
    (narrowExpanded ? open : true) && (collapsed ? true : open);

  return (
    <>
      {mobileOpen && (
        <button
          type="button"
          className="fixed inset-0 z-30 bg-overlay md:hidden"
          onClick={onCloseMobile}
          aria-label={t("actions.closeNavigation")}
        />
      )}

      {narrowExpanded && (
        <button
          type="button"
          className="fixed inset-0 top-16 z-20 hidden bg-overlay animate-fade-in md:block xl:hidden"
          onClick={() => setNarrowExpanded(false)}
          aria-label={t("actions.closeNavigation")}
        />
      )}

      <div
        className="hidden md:block md:w-17 md:shrink-0 xl:hidden"
        aria-hidden="true"
      />

      <aside
        className={cn(
          "flex flex-col border-r border-border bg-surface transition-[transform,width,box-shadow] duration-200",
          "fixed inset-y-0 left-0 z-40 w-60",
          mobileOpen ? "translate-x-0" : "-translate-x-full",
          "md:fixed md:top-16 md:bottom-0 md:left-0 md:translate-x-0",
          narrowExpanded
            ? "md:z-30 md:w-60 md:shadow-overlay"
            : "md:z-20 md:w-17 md:shadow-none",
          "xl:static xl:top-auto xl:bottom-auto xl:left-auto xl:z-20 xl:translate-x-0 xl:shadow-none",
          collapsed ? "xl:w-17" : "xl:w-60",
        )}
      >
        <div className="flex h-16 items-center justify-between border-b border-border px-3 md:hidden">
          <span className="text-style-overline uppercase text-color-muted-foreground">
            {t("navigation.workspaceGroup")}
          </span>
          <Button
            size="icon"
            variant="ghost"
            icon={<X className="h-5 w-5" />}
            onClick={onCloseMobile}
            aria-label={t("actions.closeNavigation")}
          />
        </div>

        <div
          className={cn(
            "hidden h-12 items-center border-b border-border px-3 md:flex",
            narrowExpanded ? "md:justify-between" : "md:justify-center",
            collapsed ? "xl:justify-center" : "xl:justify-between",
          )}
        >
          <span
            className={cn(
              "truncate text-style-overline uppercase text-color-muted-foreground",
              !narrowExpanded && "md:hidden",
              collapsed ? "xl:hidden" : "xl:block",
            )}
          >
            {t("navigation.workspaceGroup")}
          </span>
          <Button
            size="icon"
            variant="ghost"
            icon={<Menu className="h-5 w-5" />}
            onClick={handleToggle}
            className="shrink-0"
            aria-label={
              narrowExpanded ||
              (!collapsed &&
                typeof window !== "undefined" &&
                window.innerWidth >= 1280)
                ? t("actions.collapseSidebar")
                : t("actions.expandSidebar")
            }
          />
        </div>

        <nav
          className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3"
          aria-label={t("navigation.primary")}
        >
          {/* 1. WORKSPACE */}
          <div className="flex flex-col gap-tight">
            {workspaceItems.map(renderItem)}
          </div>

          {/* 2. MODEL PROJECT */}
          {renderGroupHeader(
            t("navigation.modelProjectGroup"),
            projectGroupOpen,
            () => setProjectGroupOpen((open) => !open),
          )}

          {isGroupVisible(projectGroupOpen) && (
            <div className="flex flex-col gap-inline">
              <div className={expandedContentClass}>
                <Select
                  size="sm"
                  value={selectedModel?.id ?? ""}
                  onChange={(nextId) => {
                    selectModel(nextId);
                    handleCloseAll();
                  }}
                  options={models.map((model) => ({
                    value: model.id,
                    label: model.name,
                  }))}
                  placeholder={t("modelSelector.empty")}
                  aria-label={t("modelSelector.label")}
                  disabled={loading || models.length === 0}
                />
              </div>
              <div className="flex flex-col gap-tight">
                {modelItems.map(renderItem)}
              </div>
            </div>
          )}

          {/* 3. ACCOUNT */}
          {renderGroupHeader(
            t("navigation.accountGroup"),
            accountGroupOpen,
            () => setAccountGroupOpen((open) => !open),
          )}

          {isGroupVisible(accountGroupOpen) && (
            <div className="flex flex-col gap-tight">
              {accountItems.map(renderItem)}
            </div>
          )}

          {/* 4. ADMINISTRATION */}
          {isStaff && (
            <>
              {renderGroupHeader(
                t("navigation.adminGroup"),
                adminGroupOpen,
                () => setAdminGroupOpen((open) => !open),
              )}
              {isGroupVisible(adminGroupOpen) && (
                <div className="flex flex-col gap-tight">
                  {adminItems.map(renderItem)}
                </div>
              )}
            </>
          )}

          <div className="mt-auto border-t border-border pt-3">
            <button
              type="button"
              onClick={logout}
              className={cn(
                "flex h-10 w-full items-center gap-3 rounded-surface px-3 text-style-body-strong text-color-muted-foreground transition-colors hover:bg-danger-subtle hover:text-color-danger",
                narrowExpanded
                  ? "md:justify-start md:px-3"
                  : "md:justify-center md:px-0",
                collapsed
                  ? "xl:justify-center xl:px-0"
                  : "xl:justify-start xl:px-3",
              )}
              title={
                !narrowExpanded || collapsed ? t("actions.logout") : undefined
              }
            >
              <LogOut className="h-5 w-5 shrink-0" />
              <span className={labelClass}>{t("actions.logout")}</span>
            </button>
          </div>
        </nav>
      </aside>
    </>
  );
}
