import { useState } from "react";
import { CircleExclamationPoint, Trash } from "lucide-react";
import { ExecutionMethod } from "appwrite";
import { account, functions } from "@/lib/appwrite";
import { authBackend, authSession } from "@/lib/auth-adapter";
import { phase2 } from "@/lib/aws-phase2/client";
import { useLanguage } from "@/lib/i18n";
import {
  ACCOUNT_DELETION_PATH,
  CONFIRM_WORD,
  DELETE_ACCOUNT_FUNCTION_ID,
  PRIVACY_EMAIL,
  requestAccountDeletion,
  requestAwsAccountDeletion,
} from "@/lib/account-deletion";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** "Delete my account" for the signed-in user (Account page, Android and web). */
export function DeleteAccountCard({ onDeleted }: { onDeleted: () => void }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    const outcome =
      authBackend() === "cognito"
        ? await requestAwsAccountDeletion((path, init) => phase2().request(path, init), () => authSession.deleteCognitoUser(), confirm)
        : await requestAccountDeletion(
            {
              createJWT: () => account.createJWT(),
              createExecution: (id, body) =>
                functions.createExecution(id, body, false, "/", ExecutionMethod.POST, { "content-type": "application/json" }),
            },
            confirm,
          );
    setBusy(false);
    if (outcome.ok) {
      setOpen(false);
      onDeleted();
      return;
    }
    setError(
      t(
        `Your account was not deleted (${outcome.message}). Try again, or email ${PRIVACY_EMAIL} from your account email.`,
        `لم يتم حذف حسابك (${outcome.message}). حاول مرة أخرى، أو راسل ${PRIVACY_EMAIL} من بريد حسابك.`,
      ),
    );
  }

  return (
    <Card className="border-red-500/30" data-function-id={DELETE_ACCOUNT_FUNCTION_ID}>
      <CardHeader>
        <CardTitle className="text-lg flex items-center gap-2 text-red-700 dark:text-red-300">
          <Trash className="h-5 w-5" />
          {t("Delete my account", "حذف حسابي")}
        </CardTitle>
        <CardDescription className="text-xs">
          {t(
            "Permanently delete your account and your data: prescriptions and their images, orders, price alerts, profile and support requests. Approved catalog corrections stay without your identity.",
            "حذف حسابك وبياناتك نهائياً: الروشتات وصورها والطلبات وتنبيهات الأسعار والملف الشخصي وطلبات الدعم. تبقى تصحيحات الدليل المعتمدة دون هويتك.",
          )}{" "}
          <a className="underline" href={ACCOUNT_DELETION_PATH}>
            {t("What is deleted and kept", "ما الذي يُحذف وما الذي يبقى")}
          </a>
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {error && (
          <Alert variant="destructive">
            <CircleExclamationPoint className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <AlertDialog open={open} onOpenChange={(next) => { if (!busy) { setOpen(next); setConfirm(""); } }}>
          <AlertDialogTrigger asChild>
            <Button variant="destructive" className="rounded-xl">
              <Trash className="h-4 w-4 me-2" />
              {t("Delete my account", "حذف حسابي")}
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t("Delete your account permanently?", "حذف حسابك نهائياً؟")}</AlertDialogTitle>
              <AlertDialogDescription>
                {t(
                  "This cannot be undone. Your account, prescriptions, orders and other personal data will be deleted and you will be signed out on every device.",
                  "لا يمكن التراجع عن ذلك. سيتم حذف حسابك والروشتات والطلبات وبياناتك الشخصية الأخرى وتسجيل خروجك من جميع الأجهزة.",
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="delete-confirm" className="text-xs font-semibold">
                {t(`Type ${CONFIRM_WORD} to confirm`, `اكتب ${CONFIRM_WORD} للتأكيد`)}
              </Label>
              <Input
                id="delete-confirm"
                dir="ltr"
                autoComplete="off"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                className="rounded-xl"
              />
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={busy}>{t("Cancel", "إلغاء")}</AlertDialogCancel>
              <Button
                variant="destructive"
                disabled={busy || confirm.trim() !== CONFIRM_WORD}
                onClick={() => void run()}
              >
                {busy ? t("Deleting…", "جارٍ الحذف…") : t("Delete permanently", "حذف نهائي")}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </CardContent>
    </Card>
  );
}
