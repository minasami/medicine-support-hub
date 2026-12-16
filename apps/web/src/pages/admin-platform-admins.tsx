/**
 * /admin/platform-admins - who may administer the platform, and the only screen that changes it.
 *
 * The rules live in the database, not here: app.platform_admin_list() and app.platform_admin_set() both refuse
 * anyone who is not already a platform administrator (the API answers 403), the setter refuses an invalid address,
 * and it refuses to remove the caller's own access so an administrator cannot lock themselves out. The page can
 * only show what those functions allow.
 *
 * An administrator is either an account carrying the platform_admin label or an email in the platform grant list;
 * both are listed here with where they came from, and removal is disabled on the caller's own row.
 */
import { useCallback, useEffect, useState } from "react";
import { CircleExclamationPoint, RefreshCw, ShieldCheck, UserMinus, UserPlus } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLanguage } from "@/lib/i18n";
import { phase2, Phase2ApiError } from "@/lib/aws-phase2/client";

type AdminRow = {
  email: string;
  source: "account" | "grant";
  granted_at: string | null;
  self: boolean;
  removable: boolean;
};

export default function AdminPlatformAdmins() {
  const { t } = useLanguage();
  const [rows, setRows] = useState<AdminRow[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await phase2().request<AdminRow[]>("/v2/admin/platform-admins");
      setRows(data);
      setForbidden(false);
    } catch (e) {
      if (e instanceof Phase2ApiError && e.status === 403) setForbidden(true);
      else setError(e instanceof Error ? e.message : t("Could not load administrators", "تعذر تحميل المشرفين"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function change(address: string, active: boolean) {
    setBusy(address);
    setError(null);
    setMessage(null);
    try {
      const data = await phase2().request<AdminRow[]>("/v2/admin/platform-admins", {
        method: "POST",
        body: { email: address, active },
      });
      setRows(data);
      if (active) {
        setEmail("");
        setMessage(t(`Administrator access granted to ${address}`, `تم منح صلاحية المشرف إلى ${address}`));
      } else {
        setMessage(t(`Administrator access removed from ${address}`, `تم سحب صلاحية المشرف من ${address}`));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Could not save the change", "تعذر حفظ التغيير"));
    } finally {
      setBusy(null);
    }
  }

  if (forbidden) {
    return (
      <div className="container mx-auto max-w-lg px-4 py-16">
        <Alert variant="destructive">
          <CircleExclamationPoint className="h-4 w-4" />
          <AlertDescription>
            {t(
              "Only a platform administrator can see or change this list.",
              "هذه القائمة متاحة لمشرف المنصة فقط.",
            )}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="container mx-auto max-w-3xl px-4 py-8">
      <div className="mb-6 flex items-start justify-between gap-3">
        <div>
          <div className="mb-2 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <ShieldCheck className="h-4 w-4" />
            {t("Platform admin", "إدارة المنصة")}
          </div>
          <h1 className="text-3xl font-bold">{t("Platform admins", "مشرفو المنصة")}</h1>
          <p className="mt-1 text-muted-foreground">
            {t(
              "Everyone who can administer the platform, and the only place to add or remove them. Your own access cannot be removed here.",
              "كل من يملك صلاحية إدارة المنصة، ومن هنا فقط يمكن إضافتهم أو إزالتهم. لا يمكن إزالة صلاحيتك من هنا.",
            )}
          </p>
        </div>
        <Button variant="outline" onClick={() => void load()} disabled={loading}>
          <RefreshCw className="mr-2 h-4 w-4" />
          {t("Refresh", "تحديث")}
        </Button>
      </div>

      {error ? (
        <Alert variant="destructive" className="mb-4">
          <CircleExclamationPoint className="h-4 w-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {message ? (
        <Alert className="mb-4">
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      ) : null}

      <Card className="mb-6">
        <CardHeader>
          <CardTitle>{t("Add an administrator", "إضافة مشرف")}</CardTitle>
        </CardHeader>
        <CardContent>
          <form
            className="flex flex-col gap-3 sm:flex-row sm:items-end"
            onSubmit={(event) => {
              event.preventDefault();
              const address = email.trim().toLowerCase();
              if (address) void change(address, true);
            }}
          >
            <div className="flex-1">
              <Label htmlFor="admin-email">{t("Email address", "البريد الإلكتروني")}</Label>
              <Input
                id="admin-email"
                type="email"
                inputMode="email"
                autoComplete="off"
                placeholder="name@example.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>
            <Button type="submit" disabled={!email.trim() || busy !== null}>
              <UserPlus className="mr-2 h-4 w-4" />
              {t("Grant admin", "منح الصلاحية")}
            </Button>
          </form>
          <p className="mt-3 text-xs text-muted-foreground">
            {t(
              "The address does not need an account yet: access starts the first time that person signs in with it.",
              "لا يحتاج البريد إلى حساب بعد: تبدأ الصلاحية عند أول تسجيل دخول به.",
            )}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            {t("Current administrators", "المشرفون الحاليون")}
            {rows ? <span className="ml-2 text-sm font-normal text-muted-foreground">{rows.length}</span> : null}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {loading && !rows ? <p className="text-muted-foreground">{t("Loading...", "جاري التحميل...")}</p> : null}
          {rows && rows.length === 0 ? (
            <p className="text-muted-foreground">{t("No administrators listed.", "لا يوجد مشرفون.")}</p>
          ) : null}
          {(rows ?? []).map((row) => (
            <div
              key={row.email}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3"
            >
              <div className="min-w-0">
                <div className="truncate font-medium">{row.email}</div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Badge variant="outline">
                    {row.source === "account"
                      ? t("account label", "صلاحية الحساب")
                      : t("email grant", "منح بالبريد")}
                  </Badge>
                  {row.self ? <Badge>{t("you", "أنت")}</Badge> : null}
                  {row.granted_at ? <span>{new Date(row.granted_at).toLocaleString()}</span> : null}
                </div>
              </div>
              <Button
                variant="outline"
                disabled={!row.removable || busy !== null}
                title={
                  row.removable
                    ? undefined
                    : t("You cannot remove your own administrator access", "لا يمكنك إزالة صلاحيتك")
                }
                onClick={() => void change(row.email, false)}
              >
                <UserMinus className="mr-2 h-4 w-4" />
                {t("Remove", "إزالة")}
              </Button>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
