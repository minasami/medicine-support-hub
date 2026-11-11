import { Card, CardContent } from "@/components/ui/card";
import { CircleExclamationPoint } from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import PartnershipLeadsPage from "@/pages/partnership-leads";
import PilotWorkspacePage from "@/pages/pilot-workspace";
import PilotGovernancePage from "@/pages/pilot-governance";
import PilotCommandCenterPage from "@/pages/pilot-command-center";
import PilotReportPage from "@/pages/pilot-report";

export default function NotFound() {
  const { t } = useLanguage();
  const path = window.location.pathname;
  if (path === "/admin/leads") return <PartnershipLeadsPage />;
  if (path.startsWith("/workspace/pilot-command/")) return <PilotCommandCenterPage />;
  if (path.startsWith("/workspace/pilot-report/")) return <PilotReportPage />;
  if (path.startsWith("/workspace/pilot-governance/")) return <PilotGovernancePage />;
  if (path.startsWith("/workspace/pilots/")) return <PilotWorkspacePage />;
  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-gray-50">
      <Card className="w-full max-w-md mx-4">
        <CardContent className="pt-6">
          <div className="flex mb-4 gap-2">
            <CircleExclamationPoint className="h-8 w-8 text-red-500" />
            <h1 className="text-2xl font-bold text-gray-900">
              {t("404 Page Not Found", "404 الصفحة غير موجودة")}
            </h1>
          </div>
          <p className="mt-4 text-sm text-gray-600">
            {t(
              "The requested page could not be found.",
              "تعذّر العثور على الصفحة المطلوبة.",
            )}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
