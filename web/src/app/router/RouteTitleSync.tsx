import { useEffect } from "react";
import { useMatches } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { setBaseDocumentTitle } from "@/shared/hooks/useDocumentTitle";

export interface RouteTitleHandle {
  titleKey: string;
}

function hasTitleKey(handle: unknown): handle is RouteTitleHandle {
  return (
    typeof handle === "object" &&
    handle !== null &&
    "titleKey" in handle &&
    typeof (handle as { titleKey?: unknown }).titleKey === "string"
  );
}

export function RouteTitleSync({
  modelName,
}: {
  modelName?: string | null;
}) {
  const matches = useMatches();
  const { t, i18n } = useTranslation("common");

  const titleKey = [...matches]
    .reverse()
    .map((match) => match.handle)
    .find(hasTitleKey)?.titleKey;

  const pageTitle = titleKey ? t(titleKey) : null;

  useEffect(() => {
    setBaseDocumentTitle([pageTitle, modelName]);
  }, [pageTitle, modelName, i18n.resolvedLanguage]);

  return null;
}
