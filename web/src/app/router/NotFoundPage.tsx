import { routes } from "@/app/router/paths";
import { Button } from "@/shared/components/ui/Button";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { FileQuestion } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

export default function NotFoundPage() {
  const { t } = useTranslation("common");
  const navigate = useNavigate();

  return (
    <Placeholder
      role="alert"
      headingAs="h1"
      icon={<FileQuestion className="h-6 w-6" />}
      title={t("errors.notFoundTitle")}
      description={t("errors.notFoundDescription")}
      action={
        <Button
          size="md"
          variant="primary"
          onClick={() => navigate(routes.projects)}
        >
          {t("errors.notFoundAction")}
        </Button>
      }
    />
  );
}
