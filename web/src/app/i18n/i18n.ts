import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { adminEn } from "@/features/admin/i18n/en";
import { adminVi } from "@/features/admin/i18n/vi";
import { apiKeysEn } from "@/features/api-keys/i18n/en";
import { apiKeysVi } from "@/features/api-keys/i18n/vi";
import { authEn } from "@/features/auth/i18n/en";
import { deploymentsEn } from "@/features/deployments/i18n/en";
import { ctEn } from "@/features/ct/i18n/en";
import { ctVi } from "@/features/ct/i18n/vi";
import { experimentsEn } from "@/features/experiments/i18n/en";
import { experimentsVi } from "@/features/experiments/i18n/vi";
import { projectsEn } from "@/features/projects/i18n/en";
import { monitoringEn } from "@/features/monitoring/i18n/en";
import { notificationsEn } from "@/features/notifications/i18n/en";
import { versionsEn } from "@/features/versions/i18n/en";
import { settingsEn } from "@/features/settings/i18n/en";
import { trainingEn } from "@/features/training/i18n/en";
import { commonEn } from "@/shared/i18n/en";
import { commonVi } from "@/shared/i18n/vi";
import { projectsVi } from "@/features/projects/i18n/vi";
import { monitoringVi } from "@/features/monitoring/i18n/vi";
import { versionsVi } from "@/features/versions/i18n/vi";
import { overviewEn } from "@/features/overview/i18n/en";
import { overviewVi } from "@/features/overview/i18n/vi";
import { authVi } from "@/features/auth/i18n/vi";
import { deploymentsVi } from "@/features/deployments/i18n/vi";
import { trainingVi } from "@/features/training/i18n/vi";
import { settingsVi } from "@/features/settings/i18n/vi";
import { notificationsVi } from "@/features/notifications/i18n/vi";
import {
  detectLanguage,
  normalizeLanguage,
  persistLanguage,
} from "@/shared/i18n/language";

const browserStorage = () => {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
};
const browserLanguages =
  typeof navigator !== "undefined"
    ? (navigator.languages ?? [navigator.language])
    : ["en"];
const initialLanguage = detectLanguage(browserStorage(), browserLanguages);
if (typeof document !== "undefined") {
  document.documentElement.lang = initialLanguage;
}
i18n.on("languageChanged", (value) => {
  const language = normalizeLanguage(value) ?? "en";
  if (typeof document !== "undefined") {
    document.documentElement.lang = language;
  }
  persistLanguage(browserStorage(), language);
});

export const resources = {
  vi: {
    admin: adminVi,
    apiKeys: apiKeysVi,
    auth: authVi,
    deployments: deploymentsVi,
    training: trainingVi,
    settings: settingsVi,
    notifications: notificationsVi,
    common: commonVi,
    projects: projectsVi,
    monitoring: monitoringVi,
    versions: versionsVi,
    overview: overviewVi,
    ct: ctVi,
    experiments: experimentsVi,
  },
  en: {
    common: commonEn,
    admin: adminEn,
    apiKeys: apiKeysEn,
    auth: authEn,
    projects: projectsEn,
    deployments: deploymentsEn,
    training: trainingEn,
    versions: versionsEn,
    monitoring: monitoringEn,
    settings: settingsEn,
    notifications: notificationsEn,
    overview: overviewEn,
    ct: ctEn,
    experiments: experimentsEn,
  },
} as const;

if (!i18n.isInitialized) {
  void i18n.use(initReactI18next).init({
    initAsync: false,
    resources,
    lng: initialLanguage,
    supportedLngs: ["en", "vi"],
    load: "languageOnly",
    fallbackLng: "en",
    defaultNS: "common",
    interpolation: { escapeValue: false },
  });
} else {
  for (const [lng, namespaces] of Object.entries(resources)) {
    for (const [ns, bundle] of Object.entries(namespaces)) {
      i18n.addResourceBundle(lng, ns, bundle, true, true);
    }
  }
}

export default i18n;
