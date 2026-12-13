import { useTranslation } from "react-i18next";
import { formatDateTime, formatNumber } from "@/shared/i18n/formatters";

export function useCtFormatters() {
  const { t, i18n } = useTranslation("ct");
  const date = (value: string | null) =>
    value ? formatDateTime(value, i18n.language) : "—";
  const number = (value?: number | null) =>
    value == null
      ? "—"
      : formatNumber(value, i18n.language, { maximumFractionDigits: 6 });
  const percent = (value?: number | null) =>
    value == null
      ? "—"
      : formatNumber(value, i18n.language, {
          style: "percent",
          maximumFractionDigits: 2,
        });
  return { t, date, number, percent };
}
