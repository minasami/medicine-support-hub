import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CircleCheck, CircleExclamationPoint, UserPlus, Users } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  inviteOrganizationMemberAction,
  listOrganizationMembersAction,
  updateOrganizationMemberAction,
  type OrganizationMemberRecord,
} from "@/lib/company-claim-server";
import { useLanguage } from "@/lib/i18n";
import {
  ALLOWED_ORGANIZATION_MEMBER_ROLES,
  type OrganizationMemberRole,
  canManageOrganizationMembers,
  countActiveOrganizationMembers,
  isAllowedOrganizationMemberRole,
  findLoadedMemberForInvite,
  isOrganizationMembersListCapped,
  memberUpdateConfirmationCopy,
  memberUpdateConfirmationKind,
  organizationMemberLabel,
} from "@/lib/organization-member-controls";

type Props = {
  organizationId: string;
  actorRole?: string | null;
  actorIsActive?: boolean | null;
  /** Reports the active member count after each successful list load. */
  onActiveCountChange?: (count: number) => void;
};

type PendingUpdate = {
  member: OrganizationMemberRecord;
  role?: OrganizationMemberRole;
  isActive?: boolean;
  inviteEmail?: string;
};

const ROLE_LABELS: Record<OrganizationMemberRole, { en: string; ar: string }> = {
  company_admin: { en: "Company admin", ar: "مسؤول الشركة" },
  member: { en: "Member", ar: "عضو" },
};

export function OrganizationMemberControls({
  organizationId,
  actorRole,
  actorIsActive,
  onActiveCountChange,
}: Props) {
  const { t } = useLanguage();
  const canManage = canManageOrganizationMembers({
    role: actorRole,
    isActive: actorIsActive,
  });
  const [members, setMembers] = useState<OrganizationMemberRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<OrganizationMemberRole>("member");
  const [draftRoles, setDraftRoles] = useState<Record<string, OrganizationMemberRole>>({});
  const [inviteBusy, setInviteBusy] = useState(false);
  const [updateBusy, setUpdateBusy] = useState(false);
  const busy = inviteBusy || updateBusy;
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingUpdate | null>(null);
  const listRequestIdRef = useRef(0);
  const onActiveCountChangeRef = useRef(onActiveCountChange);
  onActiveCountChangeRef.current = onActiveCountChange;

  const roleLabel = useCallback(
    (value: string) => {
      if (isAllowedOrganizationMemberRole(value)) {
        return t(ROLE_LABELS[value].en, ROLE_LABELS[value].ar);
      }
      return value;
    },
    [t],
  );

  const reload = useCallback(async () => {
    if (!canManage || !organizationId) {
      setMembers([]);
      return;
    }
    const requestId = ++listRequestIdRef.current;
    setLoading(true);
    setError(null);
    try {
      const rows = await listOrganizationMembersAction(organizationId);
      if (requestId !== listRequestIdRef.current) return;
      setMembers(rows);
      onActiveCountChangeRef.current?.(countActiveOrganizationMembers(rows));
      setDraftRoles(
        Object.fromEntries(
          rows
            .filter((row) => isAllowedOrganizationMemberRole(row.role))
            .map((row) => [row.id, row.role as OrganizationMemberRole]),
        ),
      );
    } catch (cause) {
      if (requestId !== listRequestIdRef.current) return;
      setMembers([]);
      setError(
        cause instanceof Error && cause.message
          ? cause.message
          : t("Could not list organization members.", "تعذر عرض أعضاء المنظمة."),
      );
    } finally {
      if (requestId === listRequestIdRef.current) setLoading(false);
    }
    // `t` is omitted so language toggles do not refetch or clear draft role changes.
  }, [canManage, organizationId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const capped = isOrganizationMembersListCapped(members.length);
  const pendingCopy = useMemo(() => {
    if (!pending) return null;
    const kind = memberUpdateConfirmationKind({
      currentRole: pending.member.role,
      nextRole: pending.role,
      currentActive: pending.member.is_active,
      nextActive: pending.isActive,
    });
    if (!kind) return null;
    return memberUpdateConfirmationCopy(kind, organizationMemberLabel(pending.member));
  }, [pending]);

  if (!canManage) return null;

  function surfaceError(cause: unknown, fallbackEn: string, fallbackAr: string) {
    const detail = cause instanceof Error ? cause.message.trim() : "";
    setError(detail || t(fallbackEn, fallbackAr));
  }

  async function applyUpdate(update: PendingUpdate) {
    setUpdateBusy(true);
    setError(null);
    setMessage(null);
    try {
      if (update.inviteEmail) {
        const saved = await inviteOrganizationMemberAction({
          organizationId,
          email: update.inviteEmail,
          role: update.role || "member",
        });
        setMessage(
          t(
            `Invited ${organizationMemberLabel(saved)} as ${ROLE_LABELS[update.role || "member"].en}.`,
            `تمت دعوة ${organizationMemberLabel(saved)} كـ ${ROLE_LABELS[update.role || "member"].ar}.`,
          ),
        );
        setEmail("");
        setRole("member");
      } else {
        const saved = await updateOrganizationMemberAction({
          organizationId,
          membershipId: update.member.id,
          role: update.role,
          isActive: update.isActive,
        });
        setMessage(
          t(
            `Updated ${organizationMemberLabel(saved)}.`,
            `تم تحديث ${organizationMemberLabel(saved)}.`,
          ),
        );
      }
      await reload();
    } catch (cause) {
      surfaceError(
        cause,
        update.inviteEmail ? "Could not invite the organization member." : "Could not update the organization member.",
        update.inviteEmail ? "تعذر دعوة عضو المنظمة." : "تعذر تحديث عضو المنظمة.",
      );
    } finally {
      setPending(null);
      setUpdateBusy(false);
    }
  }

  function requestUpdate(update: PendingUpdate) {
    const kind = memberUpdateConfirmationKind({
      currentRole: update.member.role,
      nextRole: update.role,
      currentActive: update.member.is_active,
      nextActive: update.isActive,
    });
    if (kind) {
      setPending(update);
      return;
    }
    void applyUpdate(update);
  }

  async function onInvite(event: FormEvent) {
    event.preventDefault();
    setInviteBusy(true);
    setError(null);
    setMessage(null);
    try {
      if (!isAllowedOrganizationMemberRole(role)) {
        throw new Error(t("Role must be company_admin or member.", "يجب أن يكون الدور مسؤول شركة أو عضو."));
      }
      const existing = findLoadedMemberForInvite(members, email);
      if (existing) {
        const kind = memberUpdateConfirmationKind({
          currentRole: existing.role,
          nextRole: role,
          currentActive: existing.is_active,
          nextActive: true,
        });
        if (kind) {
          setPending({
            member: existing,
            role,
            isActive: true,
            inviteEmail: email.trim(),
          });
          return;
        }
      }
      const member = await inviteOrganizationMemberAction({
        organizationId,
        email,
        role,
      });
      setMessage(
        t(
          `Invited ${organizationMemberLabel(member)} as ${ROLE_LABELS[role].en}.`,
          `تمت دعوة ${organizationMemberLabel(member)} كـ ${ROLE_LABELS[role].ar}.`,
        ),
      );
      setEmail("");
      setRole("member");
      await reload();
    } catch (cause) {
      surfaceError(cause, "Could not invite the organization member.", "تعذر دعوة عضو المنظمة.");
    } finally {
      setInviteBusy(false);
    }
  }

  return (
    <Card className="mb-8 border-sky-500/25 shadow-sm">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <Users className="h-5 w-5 text-sky-700" />
          {t("Organization members", "أعضاء المنظمة")}
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          {t(
            "Invite people to this company workspace as a company admin or member. Only an active company admin can manage this list. The server enforces a 25-member page limit and will refuse to demote or deactivate the last active company admin.",
            "ادعُ أشخاصًا إلى مساحة عمل هذه الشركة كمسؤول شركة أو عضو. يمكن لمسؤول الشركة النشط فقط إدارة هذه القائمة. يفرض الخادم حدًا قدره 25 صفًا في الصفحة، وسيرفض تخفيض رتبة أو إيقاف آخر مسؤول شركة نشط.",
          )}
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && (
          <Alert variant="destructive">
            <CircleExclamationPoint className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {message && (
          <Alert className="border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/30">
            <CircleCheck className="h-4 w-4 text-emerald-700" />
            <AlertDescription>{message}</AlertDescription>
          </Alert>
        )}
        {capped && (
          <Alert>
            <CircleExclamationPoint className="h-4 w-4" />
            <AlertDescription>
              {t(
                "This list is capped at 25 members and may be incomplete. No further rows were loaded.",
                "هذه القائمة محدودة بـ 25 عضوًا وقد تكون غير مكتملة. لم يتم تحميل صفوف إضافية.",
              )}
            </AlertDescription>
          </Alert>
        )}

        <form onSubmit={onInvite} className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Label className="text-xs font-semibold">{t("Work email", "البريد المهني")}</Label>
            <Input
              type="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="teammate@company.com"
              autoComplete="email"
              className="mt-1 rounded-xl"
              disabled={busy}
            />
          </div>
          <div>
            <Label className="text-xs font-semibold">{t("Role", "الدور")}</Label>
            <select
              className="mt-1 h-10 w-full rounded-xl border bg-background px-3 text-sm"
              value={role}
              onChange={(event) => {
                const next = event.target.value;
                if (isAllowedOrganizationMemberRole(next)) setRole(next);
              }}
              disabled={busy}
            >
              {ALLOWED_ORGANIZATION_MEMBER_ROLES.map((value) => (
                <option key={value} value={value}>
                  {roleLabel(value)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-end">
            <Button
              type="submit"
              disabled={busy}
              className="w-full rounded-xl font-semibold gap-2 sm:w-auto"
            >
              <UserPlus className="h-4 w-4" />
              {inviteBusy ? t("Inviting…", "جاري الدعوة…") : t("Send invite", "إرسال الدعوة")}
            </Button>
          </div>
        </form>

        <div className="border-t pt-3">
          <h4 className="mb-2 text-sm font-bold">
            {t("Organization members", "أعضاء المنظمة")}
            {loading && members.length === 0 ? " …" : ` (${members.length})`}
            {loading && members.length > 0 ? " …" : ""}
          </h4>
          {members.length === 0 && !loading ? (
            <p className="text-xs text-muted-foreground">
              {t("No organization members loaded.", "لم يتم تحميل أعضاء للمنظمة.")}
            </p>
          ) : (
            <ul className="space-y-2">
              {members.map((member) => {
                const draftRole = draftRoles[member.id] || (isAllowedOrganizationMemberRole(member.role) ? member.role : "member");
                const roleUnchanged = draftRole === member.role;
                return (
                  <li
                    key={member.id}
                    className="flex flex-col gap-3 rounded-xl border px-3 py-3 text-sm sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <div className="font-medium break-all">{organizationMemberLabel(member)}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <Badge variant={member.is_active ? "default" : "outline"}>
                          {member.is_active ? t("Active", "نشط") : t("Inactive", "غير نشط")}
                        </Badge>
                        <span>{roleLabel(member.role)}</span>
                      </div>
                    </div>
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <select
                        className="h-10 w-full rounded-xl border bg-background px-3 text-sm sm:w-44"
                        value={draftRole}
                        disabled={busy}
                        aria-label={t("Role", "الدور")}
                        onChange={(event) => {
                          const next = event.target.value;
                          if (isAllowedOrganizationMemberRole(next)) {
                            setDraftRoles((current) => ({ ...current, [member.id]: next }));
                          }
                        }}
                      >
                        {ALLOWED_ORGANIZATION_MEMBER_ROLES.map((value) => (
                          <option key={value} value={value}>
                            {roleLabel(value)}
                          </option>
                        ))}
                      </select>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="rounded-xl"
                        disabled={busy || roleUnchanged}
                        onClick={() =>
                          requestUpdate({
                            member,
                            role: draftRole,
                          })
                        }
                      >
                        {t("Update role", "تحديث الدور")}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={member.is_active ? "outline" : "default"}
                        className="rounded-xl"
                        disabled={busy}
                        onClick={() =>
                          requestUpdate({
                            member,
                            isActive: !member.is_active,
                          })
                        }
                      >
                        {member.is_active
                          ? t("Deactivate", "إيقاف")
                          : t("Reactivate", "إعادة التفعيل")}
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </CardContent>

      <AlertDialog open={Boolean(pending)} onOpenChange={(open) => { if (!open && !busy) setPending(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pendingCopy ? t(pendingCopy.titleEn, pendingCopy.titleAr) : t("Confirm this change?", "تأكيد هذا التغيير؟")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pendingCopy
                ? t(pendingCopy.descriptionEn, pendingCopy.descriptionAr)
                : t(
                    "If this is the last active company admin, the server will refuse the change.",
                    "إذا كان هذا آخر مسؤول شركة نشط، سيرفض الخادم التغيير.",
                  )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{t("Cancel", "إلغاء")}</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={busy || !pending}
              onClick={() => {
                if (pending) void applyUpdate(pending);
              }}
            >
              {updateBusy ? t("Updating…", "جاري التحديث…") : t("Confirm", "تأكيد")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
