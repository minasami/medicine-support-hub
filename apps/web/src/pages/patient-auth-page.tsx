import { useEffect, useState, FormEvent } from "react";
import { useLocation } from "wouter";
import { usePatientAuth } from "@/lib/patient-auth";
import { useLanguage } from "@/lib/i18n";
import { platformLogoUrl } from "@/lib/brand-assets";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Lock, Mail, Phone, User, WifiOff } from "lucide-react";
import { isBrowserOnline } from "@/lib/network-status";
import { isNativePlatform } from "@/lib/native-mlkit-barcode";
import { classifyOAuthReason } from "@/lib/oauth-callback";
import { safeInternalPath } from "@/lib/auth-return";
import { OAUTH_CONFLICT_MESSAGE, OAUTH_CONFLICT_RESET_HINT, resetPasswordHref } from "@/lib/oauth-link";
import { AUTH_UNAVAILABLE } from "@/lib/auth-adapter/patient-session";

export default function PatientAuthPage() {
  const { t } = useLanguage();
  const { signIn, signUp, confirmSignUp, resendSignUpCode, signInWithGoogle, isAuthenticated } = usePatientAuth();
  const [, setLocation] = useLocation();

  const queryParams = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : new URLSearchParams();
  const nextPath = safeInternalPath(queryParams.get("next")) || "/account";
  const onSignupPath = typeof window !== "undefined" && /\/signup\/?$/.test(window.location.pathname);
  const initialTab = onSignupPath || queryParams.get("mode") === "signup" ? "signup" : "signin";
  const oauthFlag = queryParams.get("oauth");
  // Raw reason is untrusted URL input: only ever mapped to a fixed code, never rendered.
  const oauthReasonCode = classifyOAuthReason(
    queryParams.get("reason") || queryParams.get("error") || queryParams.get("error_description"),
  );

  const [activeTab, setActiveTab] = useState(initialTab);

  // A refused sign-in or sign-up must never read as anything else. The backend code decides the wording, not the form.
  const authErrorMessage = (err: { code?: string; message?: string } | null | undefined, action: "signin" | "signup", fallback: string) => {
    if (err?.code === AUTH_UNAVAILABLE) {
      return action === "signup"
        ? t("Sign-up is temporarily unavailable. Nothing was changed.", "إنشاء الحساب غير متاح مؤقتاً. لم يتغيّر أي شيء.")
        : t("Sign-in is temporarily unavailable. Nothing was changed.", "تسجيل الدخول غير متاح مؤقتاً. لم يتغيّر أي شيء.");
    }
    return err?.message || fallback;
  };
  
  // Sign In state
  const [signInEmail, setSignInEmail] = useState("");
  const [signInPassword, setSignInPassword] = useState("");
  const [signInLoading, setSignInLoading] = useState(false);
  const [signInError, setSignInError] = useState<string | null>(null);
  const [oauthBanner] = useState(() => {
    if (oauthFlag === "unavailable") {
      return [
        "Google sign-in is temporarily unavailable. Use email and password, or try again shortly.",
        "تسجيل الدخول عبر Google غير متاح مؤقتًا. استخدم البريد وكلمة المرور، أو حاول لاحقًا.",
      ] as const;
    }
    if (oauthFlag === "failed") {
      if (oauthReasonCode === "network") {
        return [
          "Google sign-in needs a network connection. Check Wi‑Fi or mobile data and try again.",
          "تسجيل الدخول عبر Google يحتاج اتصالاً. تحقق من الواي فاي أو بيانات الجوال وحاول مجددًا.",
        ] as const;
      }
      if (oauthReasonCode === "user_already_exists") {
        return OAUTH_CONFLICT_MESSAGE;
      }
      if (oauthReasonCode === "user_blocked") {
        return [
          "This account is disabled. Please contact support.",
          "هذا الحساب معطّل. يرجى التواصل مع الدعم.",
        ] as const;
      }
      if (oauthReasonCode === "cancelled") {
        return [
          "Google sign-in was cancelled. You can try again or use email instead.",
          "تم إلغاء تسجيل الدخول عبر Google. يمكنك المحاولة مجددًا أو استخدام البريد.",
        ] as const;
      }
      return [
        "Google sign-in did not finish. Please try again, or continue with email.",
        "لم يكتمل تسجيل الدخول عبر Google. حاول مجددًا أو تابع بالبريد.",
      ] as const;
    }
    return null;
  });

  // Sign Up state
  const [signUpFullName, setSignUpFullName] = useState("");
  const [signUpEmail, setSignUpEmail] = useState("");
  const [signUpPhone, setSignUpPhone] = useState("");
  const [signUpPassword, setSignUpPassword] = useState("");
  const [signUpLoading, setSignUpLoading] = useState(false);
  const [signUpError, setSignUpError] = useState<string | null>(null);
  const [signUpSuccess, setSignUpSuccess] = useState<"code" | "redirecting" | "confirmed" | null>(null);
  const [signUpNeedsCode, setSignUpNeedsCode] = useState(false);
  const [signUpCode, setSignUpCode] = useState("");
  const [signUpConfirming, setSignUpConfirming] = useState(false);
  const [signUpResendNotice, setSignUpResendNotice] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);

  if (isAuthenticated) {
    setLocation(nextPath);
  }

  const handleSignIn = async (e: FormEvent) => {
    e.preventDefault();
    setSignInLoading(true);
    setSignInError(null);
    try {
      await signIn(signInEmail.trim(), signInPassword);
      setLocation(nextPath);
    } catch (err: any) {
      setSignInError(authErrorMessage(err, "signin", t("Sign in failed. Please check your credentials.", "فشل تسجيل الدخول. يرجى التأكد من البيانات.")));
    } finally {
      setSignInLoading(false);
    }
  };

  const handleSignUp = async (e: FormEvent) => {
    e.preventDefault();
    setSignUpLoading(true);
    setSignUpError(null);
    setSignUpSuccess(null);
    try {
      const res = await signUp(signUpEmail.trim(), signUpPassword, signUpFullName.trim(), signUpPhone.trim());
      if (res.requiresEmailConfirmation) {
        setSignUpNeedsCode(true);
        setSignUpCode("");
        setSignUpSuccess("code");
      } else {
        setSignUpSuccess("redirecting");
        // Full page load, not client-side navigation: the profile the sign-up just wrote has to be read again on
        // boot, or the account page shows the email prefix instead of the name the visitor typed.
        setTimeout(() => window.location.assign(nextPath), 1200);
      }
    } catch (err: any) {
      setSignUpError(authErrorMessage(err, "signup", t("Failed to register account.", "فشل إنشاء الحساب.")));
    } finally {
      setSignUpLoading(false);
    }
  };

  /** Fixed wording per Cognito code: the visitor must be able to tell a typo from an expired code. */
  const confirmCodeError = (err: { code?: string; message?: string } | null | undefined) => {
    switch (err?.code) {
      case "CodeMismatchException":
        return t("That code does not match. Check the email and try again.", "هذا الرمز غير مطابق. تحقق من البريد وحاول مرة أخرى.");
      case "ExpiredCodeException":
      case "NotAuthorizedException":
        return t("That code is no longer valid. Send a new one.", "هذا الرمز لم يعد صالحاً. اطلب رمزاً جديداً.");
      case "LimitExceededException":
      case "TooManyRequestsException":
        return t("Too many tries. Wait a minute and try again.", "محاولات كثيرة. انتظر دقيقة وحاول مرة أخرى.");
      default:
        return err?.message || t("Could not confirm the code. Try again.", "تعذّر تأكيد الرمز. حاول مرة أخرى.");
    }
  };

  const handleConfirmSignUp = async (e: FormEvent) => {
    e.preventDefault();
    setSignUpError(null);
    setSignUpConfirming(true);
    try {
      await confirmSignUp(signUpEmail.trim(), signUpCode.trim(), signUpPassword, signUpFullName.trim());
      setSignUpSuccess("confirmed");
      setTimeout(() => window.location.assign(nextPath), 800);
    } catch (err: any) {
      setSignUpError(confirmCodeError(err));
    } finally {
      setSignUpConfirming(false);
    }
  };

  const handleResendSignUpCode = async () => {
    // Cognito does not refuse a second resend seconds after the first, and every press sends a real email: the
    // cooldown is the only thing standing between a visitor and a flagged sending domain.
    if (resendCooldown > 0) return;
    setSignUpError(null);
    setSignUpResendNotice(false);
    try {
      await resendSignUpCode(signUpEmail.trim());
      setSignUpResendNotice(true);
      setResendCooldown(60);
    } catch (err: any) {
      setSignUpError(err?.message || t("Could not send a new code. Try again in a moment.", "تعذّر إرسال رمز جديد. حاول بعد قليل."));
    }
  };

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const id = window.setTimeout(() => setResendCooldown(resendCooldown - 1), 1000);
    return () => window.clearTimeout(id);
  }, [resendCooldown]);

  return (
    <div className="container mx-auto max-w-lg px-4 py-10 sm:py-16">
      <Card className="border-emerald-500/20 shadow-xl overflow-hidden bg-card">
        <div className="bg-gradient-to-br from-emerald-600 via-teal-600 to-teal-700 p-6 sm:p-8 text-white text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center overflow-hidden rounded-2xl bg-white shadow-lg shadow-black/10 ring-1 ring-emerald-500/15">
            <img src={platformLogoUrl()} alt="" width={56} height={56} className="h-full w-full object-contain" />
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight">
            {t("Welcome back", "مرحبًا بعودتك")}
          </h1>
          <p className="text-xs sm:text-sm text-emerald-50/95 mt-1.5 leading-relaxed">
            {t(
              "Sign in to save your profile, track support requests, or open company tools.",
              "سجّل الدخول لحفظ ملفك، تتبع طلبات الدعم، أو فتح أدوات الشركة."
            )}
          </p>
          {isNativePlatform() ? (
            <p className="mt-2 text-[11px] text-emerald-50/85 leading-relaxed">
              {t(
                "In the app, Google opens a secure browser window and returns you here when done.",
                "في التطبيق، يفتح Google نافذة متصفح آمنة ثم يعيدك إلى هنا عند الانتهاء.",
              )}
            </p>
          ) : null}
        </div>

        <CardContent className="p-6">
          <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
            <TabsList className="grid grid-cols-2 w-full mb-6 rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
              <TabsTrigger value="signin" className="font-bold text-xs rounded-lg">
                {t("Sign In", "تسجيل الدخول")}
              </TabsTrigger>
              <TabsTrigger value="signup" className="font-bold text-xs rounded-lg">
                {t("Register Account", "إنشاء حساب جديد")}
              </TabsTrigger>
            </TabsList>

            {/* SIGN IN TAB */}
            <TabsContent value="signin" className="space-y-4">
              {(oauthBanner || signInError) && (
                <Alert variant="destructive">
                  <AlertDescription className="flex items-start gap-2">
                    {(oauthBanner && /network|offline|connection/i.test(oauthBanner[0])) ||
                    (signInError && /offline|network|connection/i.test(signInError)) ||
                    !isBrowserOnline() ? (
                      <WifiOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                    ) : null}
                    <span>
                      {oauthBanner
                        ? t(oauthBanner[0], oauthBanner[1])
                        : signInError}
                      {oauthReasonCode === "user_already_exists" && oauthBanner ? (
                        <>
                          {" "}
                          <a
                            href={resetPasswordHref(signInEmail)}
                            className="font-semibold underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                          >
                            {t(OAUTH_CONFLICT_RESET_HINT[0], OAUTH_CONFLICT_RESET_HINT[1])}
                          </a>
                        </>
                      ) : null}
                    </span>
                  </AlertDescription>
                </Alert>
              )}

              <Button
                type="button"
                variant="outline"
                className="w-full h-11 gap-2 rounded-xl border-border bg-background font-semibold shadow-sm"
                onClick={() => {
                  if (!isBrowserOnline()) {
                    setSignInError(
                      t(
                        "You appear offline. Reconnect to continue with Google, or try email when you are back online.",
                        "يبدو أنك غير متصل. أعد الاتصال للمتابعة عبر Google، أو استخدم البريد عند عودة الاتصال.",
                      ),
                    );
                    return;
                  }
                  setSignInError(null);
                  signInWithGoogle(nextPath);
                }}
                aria-label={t("Continue with Google", "المتابعة عبر Google")}
              >
                <svg className="h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#EA4335" d="M12 10.2v3.6h5.1c-.2 1.2-.9 2.2-1.9 2.9l3.1 2.4c1.8-1.7 2.8-4.1 2.8-7 0-.7-.1-1.3-.2-1.9H12z" />
                  <path fill="#34A853" d="M6.6 14.3l-.5.4-2.7 2.1C5.1 19.5 8.3 21.5 12 21.5c2.7 0 5-.9 6.7-2.4l-3.1-2.4c-.9.6-2 .9-3.6.9-2.8 0-5.1-1.9-5.9-4.4z" />
                  <path fill="#4A90E2" d="M3.4 7.2C2.7 8.6 2.3 10.2 2.3 12s.4 3.4 1.1 4.8l3.2-2.5c-.2-.6-.3-1.2-.3-2.3s.1-1.7.3-2.3L3.4 7.2z" />
                  <path fill="#FBBC05" d="M12 4.8c1.5 0 2.8.5 3.9 1.5l2.9-2.9C16.9 1.7 14.7.7 12 .7 8.3.7 5.1 2.7 3.4 5.9l3.2 2.5C7 6.7 9.3 4.8 12 4.8z" />
                </svg>
                {t("Continue with Google", "المتابعة عبر Google")}
              </Button>

              <div className="relative text-center text-[11px] text-muted-foreground">
                <span className="relative z-10 bg-card px-3">
                  {t("or continue with email", "أو المتابعة بالبريد")}
                </span>
                <div className="absolute inset-x-0 top-1/2 border-t border-border/70" />
              </div>

              <form onSubmit={handleSignIn} className="space-y-4">
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">{t("Email Address", "البريد الإلكتروني")}</Label>
                  <div className="relative">
                    <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      type="email"
                      value={signInEmail}
                      onChange={(e) => setSignInEmail(e.target.value)}
                      placeholder="user@example.com"
                      className="h-11 pl-9 rounded-xl"
                      required
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">{t("Password", "كلمة المرور")}</Label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      type="password"
                      value={signInPassword}
                      onChange={(e) => setSignInPassword(e.target.value)}
                      placeholder="••••••••"
                      className="h-11 pl-9 rounded-xl"
                      required
                    />
                  </div>
                </div>

                <Button
                  type="submit"
                  disabled={signInLoading}
                  className="w-full h-11 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow transition-all duration-200"
                >
                  {signInLoading ? t("Signing in…", "جاري تسجيل الدخول…") : t("Sign in", "تسجيل الدخول")}
                </Button>
              </form>

              <div className="border-t pt-4 text-center">
                <button
                  type="button"
                  onClick={() => setLocation("/industry")}
                  className="text-xs text-emerald-700 hover:underline font-semibold"
                >
                  {t("Are you a Company Representative or CEO? Register here →", "هل أنت ممثل شركة أو رئيس تنفيذي؟ سجل هنا ←")}
                </button>
              </div>
            </TabsContent>

            {/* SIGN UP TAB */}
            <TabsContent value="signup" className="space-y-4">
              {signUpError && (
                <Alert variant="destructive">
                  <AlertDescription>{signUpError}</AlertDescription>
                </Alert>
              )}
              {signUpSuccess && (
                <Alert className="border-emerald-500/40 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100">
                  <AlertDescription>
                    {signUpSuccess === "code"
                      ? t("Account registered. We sent a code to your email — enter it below to finish.", "تم إنشاء الحساب. أرسلنا رمزاً إلى بريدك — أدخله أدناه لإكمال التسجيل.")
                      : signUpSuccess === "redirecting"
                        ? t("Account registered successfully! Redirecting…", "تم إنشاء الحساب بنجاح! جاري التوجيه…")
                        : t("Email confirmed. Taking you to your account…", "تم تأكيد البريد. جاري نقلك إلى حسابك…")}
                  </AlertDescription>
                </Alert>
              )}

              {signUpResendNotice && (
                <Alert className="border-emerald-500/40 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100">
                  <AlertDescription>
                    {t("A new code is on its way to your email.", "تم إرسال رمز جديد إلى بريدك.")}
                  </AlertDescription>
                </Alert>
              )}

              {signUpNeedsCode ? (
                <form onSubmit={handleConfirmSignUp} className="space-y-4">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold">{t("Code from the email", "الرمز الموجود في البريد")}</Label>
                    <Input
                      type="text"
                      value={signUpCode}
                      onChange={(e) => setSignUpCode(e.target.value)}
                      placeholder="123456"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      dir="ltr"
                      className="h-11 rounded-xl text-center tracking-[0.4em] font-semibold"
                      required
                    />
                    <p className="text-[11px] text-muted-foreground">
                      {t(`We sent it to ${signUpEmail}.`, `أرسلناه إلى ${signUpEmail}.`)}
                    </p>
                  </div>
                  <Button
                    type="submit"
                    disabled={signUpConfirming}
                    className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2.5 rounded-xl shadow transition-all duration-200"
                  >
                    {signUpConfirming ? t("Confirming…", "جاري التأكيد…") : t("Confirm email →", "تأكيد البريد ←")}
                  </Button>
                  <div className="flex items-center justify-between text-xs">
                    <button
                      type="button"
                      onClick={handleResendSignUpCode}
                      disabled={resendCooldown > 0}
                      className="font-semibold text-emerald-700 hover:underline disabled:text-muted-foreground disabled:no-underline disabled:cursor-not-allowed"
                    >
                      {resendCooldown > 0
                        ? t(`Send a new code (${resendCooldown}s)`, `إرسال رمز جديد (${resendCooldown} ث)`)
                        : t("Send a new code", "إرسال رمز جديد")}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSignUpNeedsCode(false);
                        setSignUpSuccess(null);
                        setSignUpError(null);
                        setSignUpResendNotice(false);
                        setResendCooldown(0);
                      }}
                      className="text-muted-foreground hover:underline"
                    >
                      {t("Use a different email", "استخدام بريد آخر")}
                    </button>
                  </div>
                </form>
              ) : (
              <form onSubmit={handleSignUp} className="space-y-4">
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">{t("Full Name", "الاسم الكامل")}</Label>
                  <div className="relative">
                    <User className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      type="text"
                      value={signUpFullName}
                      onChange={(e) => setSignUpFullName(e.target.value)}
                      placeholder="e.g. Dr. Ahmed Hassan"
                      className="h-11 pl-9 rounded-xl"
                      required
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">{t("Email Address", "البريد الإلكتروني")}</Label>
                  <div className="relative">
                    <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      type="email"
                      value={signUpEmail}
                      onChange={(e) => setSignUpEmail(e.target.value)}
                      placeholder="user@example.com"
                      className="h-11 pl-9 rounded-xl"
                      required
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">{t("Mobile Phone Number (optional)", "رقم الهاتف المحمول (اختياري)")}</Label>
                  <div className="relative">
                    <Phone className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      type="tel"
                      value={signUpPhone}
                      onChange={(e) => setSignUpPhone(e.target.value)}
                      placeholder="+20 100 000 0000"
                      className="h-11 pl-9 rounded-xl"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">{t("Password (8+ characters)", "كلمة المرور (٨ أحرف على الأقل)")}</Label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      type="password"
                      value={signUpPassword}
                      onChange={(e) => setSignUpPassword(e.target.value)}
                      placeholder="••••••••"
                      className="h-11 pl-9 rounded-xl"
                      minLength={8}
                      required
                    />
                  </div>
                </div>

                <Button
                  type="submit"
                  disabled={signUpLoading}
                  className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2.5 rounded-xl shadow transition-all duration-200"
                >
                  {signUpLoading ? t("Registering account…", "جاري إنشـاء الحساب…") : t("Create Account →", "إنشـاء حساب جديد ←")}
                </Button>
              </form>
              )}

              <div className="border-t pt-4 text-center">
                <button
                  type="button"
                  onClick={() => setLocation("/industry")}
                  className="text-xs text-emerald-700 hover:underline font-semibold"
                >
                  {t("Register as Authorized Company Representative →", "التسجيل كممثل معتمد لشركة دوائية ←")}
                </button>
              </div>
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
    </div>
  );
}
