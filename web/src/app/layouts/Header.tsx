import { useQuery } from "@tanstack/react-query";
import {
  Check,
  createLucideIcon,
  Laptop,
  LogOut,
  Menu,
  Moon,
  Plus,
  Settings,
  Sun,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import MLlifeLogo from "@/assets/icons/MLlife.png";
import type { ThemeMode } from "@/app/theme/theme";
import { routes } from "@/app/router/paths";
import { useTheme } from "@/app/theme/useTheme";
import { useAuth } from "@/features/auth/hooks/useAuth";
import { useModelSelection } from "@/features/projects/hooks/useModelSelection";
import { NotificationDropdown } from "@/features/notifications/components/NotificationDropdown";
import { getProfile } from "@/features/settings/api/profileApi";
import { settingsQueryKeys } from "@/features/settings/queryKeys";
import { Avatar } from "@/shared/components/ui/Avatar";
import { Button } from "@/shared/components/ui/Button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuItemIndicator,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/components/ui/DropdownMenu";
import { ModelStatusBadge } from "@/shared/components/ui/ModelStatusBadge";
import { Search } from "@/shared/components/ui/Search";

const themeOptions: Array<{ value: ThemeMode; icon: typeof Sun }> = [
  { value: "light", icon: Sun },
  { value: "dark", icon: Moon },
  { value: "system", icon: Laptop },
];

const VnIcon = createLucideIcon("vn", [
  ["path", { d: "m3 6 4 12 4-12", key: "v" }],
  ["path", { d: "M14 18V6l7 12V6", key: "n" }],
]);

const EnIcon = createLucideIcon("en", [
  ["path", { d: "M10.5 6H3v12h7.5", key: "e-body" }],
  ["path", { d: "M3 12h6.5", key: "e-mid" }],
  ["path", { d: "M14 18V6l7 12V6", key: "n" }],
]);

export default function Header({
  onOpenNavigation,
}: {
  onOpenNavigation: () => void;
}) {
  const navigate = useNavigate();
  const { t, i18n } = useTranslation("common");
  const { logout } = useAuth();
  const { models } = useModelSelection();
  const { mode, resolvedTheme, setMode } = useTheme();
  const [search, setSearch] = useState("");

  const { data: profile = null } = useQuery({
    queryKey: settingsQueryKeys.profile(),
    queryFn: getProfile,
  });

  return (
    <header className="relative z-30 flex h-16 shrink-0 items-center justify-between border-b border-border bg-surface px-3 md:px-4 xl:px-5">
      <Button
        size="icon"
        variant="ghost"
        icon={<Menu className="h-5 w-5" />}
        onClick={onOpenNavigation}
        className="md:hidden"
        aria-label={t("actions.openNavigation")}
      />

      <button
        type="button"
        onClick={() => navigate("/dashboard/projects")}
        className="hidden min-w-40 shrink-0 items-center gap-3 rounded-surface focus-visible:ring-2 focus-visible:ring-ring sm:flex xl:min-w-48"
      >
        <img src={MLlifeLogo} alt="" className="h-7 w-7" />
        <span className="text-style-section-title font-semibold text-color-foreground">
          {/* i18n-ignore: MLlife is the product brand. */}
          <span className="text-color-info">ML</span>
          {/* i18n-ignore: MLlife is the product brand. */}
          <span className="text-color-foreground italic">life</span>
        </span>
      </button>

      <div className="mx-1 min-w-0 flex-1 sm:mx-3 sm:max-w-md lg:absolute lg:left-1/2 lg:top-1/2 lg:w-[min(420px,42vw)] lg:-translate-x-1/2 lg:-translate-y-1/2">
        <Search
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t("modelSelector.search")}
          aria-label={t("modelSelector.search")}
          clearAriaLabel={t("modelSelector.clearSearch")}
          suggestions={models.map((model) => ({
            value: model.id,
            label: model.name,
            description: (
              <ModelStatusBadge
                deletionState={model.deletion_state}
                lifecycleStatus={model.lifecycle_status}
              />
            ),
          }))}
          suggestionsEmptyMessage={t("modelSelector.noMatches")}
          onSuggestionSelect={(id) => {
            setSearch("");
            navigate(`/dashboard/projects/${id}/overview`);
          }}
          suggestionsFooter={
            <Button
              variant="ghost"
              size="md"
              fullWidth
              icon={<Plus className="h-4 w-4" />}
              onClick={() => {
                setSearch("");
                navigate(routes.newProject);
              }}
              className="justify-start rounded-compact px-3 hover:scale-100 hover:bg-muted hover:text-color-foreground active:scale-100 active:bg-muted"
            >
              {t("actions.uploadModel")}
            </Button>
          }
        />
      </div>

      <div className="flex min-w-0 shrink-0 items-center justify-end gap-1 sm:min-w-40 sm:gap-2 xl:min-w-48">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="icon"
              variant="secondary"
              icon={
                (i18n.resolvedLanguage ?? "en").startsWith("vi") ? (
                  <VnIcon className="h-5 w-5" />
                ) : (
                  <EnIcon className="h-5 w-5" />
                )
              }
              aria-label={t("language.current", {
                language: t(`language.${i18n.resolvedLanguage ?? "en"}`),
              })}
              title={t("language.current", {
                language: t(`language.${i18n.resolvedLanguage ?? "en"}`),
              })}
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent className="min-w-44 animate-fade-in">
            <DropdownMenuLabel className="px-2 py-1.5 text-style-overline uppercase">
              {t("language.label")}
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={i18n.resolvedLanguage ?? "en"}
              onValueChange={(value) => {
                void i18n.changeLanguage(value);
              }}
            >
              {(["vi", "en"] as const).map((language) => (
                <DropdownMenuRadioItem key={language} value={language}>
                  <span className="flex-1">{t(`language.${language}`)}</span>
                  <DropdownMenuItemIndicator>
                    <Check className="h-4 w-4 text-color-primary" />
                  </DropdownMenuItemIndicator>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="icon"
              variant="secondary"
              icon={
                resolvedTheme === "dark" ? (
                  <Moon className="h-5 w-5" />
                ) : (
                  <Sun className="h-5 w-5" />
                )
              }
              aria-label={t("theme.current", { mode: t(`theme.${mode}`) })}
              title={t("theme.current", { mode: t(`theme.${mode}`) })}
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent className="min-w-44 animate-fade-in">
            <DropdownMenuLabel className="px-2 py-1.5 text-style-overline uppercase">
              {t("theme.appearance")}
            </DropdownMenuLabel>
            {themeOptions.map((option) => {
              const Icon = option.icon;
              return (
                <DropdownMenuItem
                  key={option.value}
                  onSelect={() => setMode(option.value)}
                  className="h-9 px-2"
                >
                  <Icon className="h-4 w-4 text-color-muted-foreground" />
                  <span className="flex-1">{t(`theme.${option.value}`)}</span>
                  {mode === option.value && (
                    <Check className="h-4 w-4 text-color-primary" />
                  )}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>

        <NotificationDropdown />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="icon"
              variant="secondary"
              className="group relative overflow-hidden rounded-full border border-border bg-surface text-style-body-strong text-color-primary-foreground shadow-control sm:ml-2"
              aria-label={t("userMenu.open")}
            >
              <Avatar
                src={profile?.avatar}
                name={profile?.full_name || t("profile.initialsFallback")}
                email={profile?.email}
                alt=""
                className="h-full w-full"
              />
              <div className="pointer-events-none absolute inset-0 rounded-full bg-surface-hover opacity-0 transition-opacity group-hover:opacity-40 group-active:opacity-60" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-56 p-2 animate-fade-in">
            <DropdownMenuLabel className="px-3 py-2">
              <p className="truncate text-style-body-strong text-color-foreground">
                {profile?.full_name || t("profile.fallbackName")}
              </p>
              <p className="truncate text-style-caption text-color-muted-foreground">
                {profile?.email || t("profile.signedIn")}
              </p>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => navigate("/dashboard/settings")}
              className="h-10 px-2"
            >
              <Settings className="h-4 w-4 text-color-muted-foreground" />
              {t("navigation.setting")}
            </DropdownMenuItem>
            <DropdownMenuItem
              tone="danger"
              onSelect={logout}
              className="h-10 px-2"
            >
              <LogOut className="h-4 w-4" /> {t("actions.logout")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
