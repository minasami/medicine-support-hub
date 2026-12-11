/**
 * Company team management on the AWS Phase 2 API.
 *
 * GET/POST /v2/supplier/team and PATCH /v2/supplier/team/{memberId}. The list is what the company has recorded;
 * an invite does not send an email yet and does not grant workspace access, and the panel says so instead of
 * implying that the person can already sign in.
 */
import { FormEvent, useCallback, useEffect, useState } from "react";
import { CircleCheck, LoaderCircle, UserPlus, Users } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLanguage } from "@/lib/i18n";
import { Phase2ApiError, phase2 } from "@/lib/aws-phase2/client";

type TeamRole = "owner" | "editor" | "viewer";
type TeamStatus = "invited" | "active" | "revoked";

type TeamMember = {
  /** The API returns document ids as $id; older shapes used id. */
  $id?: string;
  id?: string;
  email: string;
  role: TeamRole;
  status: TeamStatus;
  user_id: string | null;
  created_at: string | null;
};

const ROLES: TeamRole[] = ["owner", "editor", "viewer"];

function rowId(member: TeamMember): string {
  return member.$id ?? member.id ?? "";
}

export function SupplierTeamPanel({
  companySlug,
  companyName,
}: {
  companySlug: string;
  companyName: string;
}) {
  const { t } = useLanguage();
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<TeamRole>("editor");
  const [notice, setNotice] = useState<string | null>(null);

  const roleLabel = (role: TeamRole) =>
    ({
      owner: t("Owner", "مالك"),
      editor: t("Editor", "محرّر"),
      viewer: t("Viewer", "مطّلع"),
    })[role];

  const statusLabel = (status: TeamStatus) =>
    ({
      invited: t("Invited", "مدعو"),
      active: t("Active", "نشط"),
      revoked: t("Revoked", "ملغى"),
    })[status];

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await phase2().request<TeamMember[]>("/v2/supplier/team", {
        query: { company: companySlug },
      });
      setMembers(Array.isArray(rows) ? rows : []);
    } catch (err) {
      setError(
        err instanceof Phase2ApiError
          ? err.message
          : t("Could not load the team.", "تعذر تحميل الفريق."),
      );
    } finally {
      setLoading(false);
    }
  }, [companySlug, t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function invite(event: FormEvent) {
    event.preventDefault();
    const email = inviteEmail.trim().toLowerCase();
    if (!email) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await phase2().request<TeamMember>("/v2/supplier/team", {
        method: "POST",
        body: { company: companySlug, email, role: inviteRole },
      });
      setInviteEmail("");
      setNotice(
        t(
          "Invite recorded. No email was sent and no access was granted yet.",
          "تم تسجيل الدعوة. لم يُرسل بريد ولم يُمنح وصول بعد.",
        ),
      );
      await load();
    } catch (err) {
      setError(
        err instanceof Phase2ApiError
          ? err.message
          : t("Could not record the invite.", "تعذر تسجيل الدعوة."),
      );
    } finally {
      setBusy(false);
    }
  }

  async function patch(member: TeamMember, body: { role?: TeamRole; status?: TeamStatus }) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const row = await phase2().request<TeamMember>(`/v2/supplier/team/${rowId(member)}`, {
        method: "PATCH",
        body,
      });
      setMembers((current) => current.map((item) => (rowId(item) === rowId(row) ? { ...item, ...row } : item)));
    } catch (err) {
      setError(
        err instanceof Phase2ApiError ? err.message : t("Could not update the member.", "تعذر تحديث العضو."),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users className="h-5 w-5 text-primary" />
            {t("Team", "الفريق")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <Alert>
            <AlertDescription>
              {t(
                "An invite is recorded against the company here. It does not send an email yet, and the person cannot sign in to this workspace until access is wired - they get nothing to click today.",
                "تُسجَّل الدعوة باسم الشركة هنا. لا يُرسل بريد بعد، ولا يستطيع الشخص الدخول إلى مساحة العمل قبل ربط الوصول - لا يوجد رابط يضغطه اليوم.",
              )}
            </AlertDescription>
          </Alert>

          {loading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle className="h-4 w-4 animate-spin" />
              {t("Loading the team…", "جارٍ تحميل الفريق…")}
            </div>
          ) : members.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("No teammates recorded yet.", "لا يوجد أعضاء مسجّلون بعد.")}
            </p>
          ) : (
            <ul className="divide-y divide-border rounded-xl border border-border">
              {members.map((member) => (
                <li
                  key={rowId(member)}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{member.email}</p>
                    <p className="text-xs text-muted-foreground">
                      {statusLabel(member.status)}
                      {member.user_id
                        ? ` · ${t("linked account", "حساب مرتبط")}`
                        : ` · ${t("no account linked", "لا يوجد حساب مرتبط")}`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="secondary">{roleLabel(member.role)}</Badge>
                    <select
                      className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                      value={member.role}
                      disabled={busy}
                      onChange={(event) =>
                        void patch(member, { role: event.target.value as TeamRole })
                      }
                      aria-label={t("Member role", "دور العضو")}
                    >
                      {ROLES.map((role) => (
                        <option key={role} value={role}>
                          {roleLabel(role)}
                        </option>
                      ))}
                    </select>
                    {member.status !== "revoked" && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => void patch(member, { status: "revoked" })}
                      >
                        {t("Revoke", "إلغاء")}
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {notice && (
            <Alert>
              <AlertDescription className="flex items-center gap-2">
                <CircleCheck className="h-4 w-4" />
                {notice}
              </AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <UserPlus className="h-5 w-5 text-primary" />
            {t("Add a teammate", "إضافة عضو")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form className="flex flex-wrap items-end gap-3" onSubmit={invite}>
            <div className="min-w-[220px] flex-1 space-y-2">
              <Label htmlFor="team-email">{t("Work email", "بريد العمل")}</Label>
              <Input
                id="team-email"
                type="email"
                required
                value={inviteEmail}
                onChange={(event) => setInviteEmail(event.target.value)}
                placeholder={`name@${companyName.toLowerCase().replace(/[^a-z0-9]+/g, "") || "company"}.com`}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="team-role">{t("Role", "الدور")}</Label>
              <select
                id="team-role"
                className="h-10 rounded-md border border-input bg-background px-3 text-sm"
                value={inviteRole}
                onChange={(event) => setInviteRole(event.target.value as TeamRole)}
              >
                {ROLES.map((role) => (
                  <option key={role} value={role}>
                    {roleLabel(role)}
                  </option>
                ))}
              </select>
            </div>
            <Button type="submit" disabled={busy}>
              {busy && <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />}
              {t("Record invite", "تسجيل الدعوة")}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
