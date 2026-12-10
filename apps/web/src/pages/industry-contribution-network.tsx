/* eslint-disable @typescript-eslint/no-explicit-any */
import { FormEvent, useEffect, useMemo, useState } from "react";
import {
  CircleExclamationPoint,
  BuildingComplex,
  CircleCheck,
  ChevronDown,
  FileCheckCorner,
  FileSpreadsheet,
  Earth,
  Layers,
  Mail,
  Paperclip,
  Phone,
  Plus,
  Search,
  ShieldCheck,
  CloudUpload,
  User,
  UserCheck,
  X,
} from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import { usePatientAuth } from "@/lib/patient-auth";
import { fetchCompanyDirectoryPage } from "@/lib/company-directory";
import { account } from "@/lib/appwrite";
import { COGNITO_SESSION_KEY } from "@/lib/auth-adapter/session";
import { claimSubmitSucceeded, submitCompanyClaim } from "@/lib/company-claims-data";
import { uploadClaimProof } from "@/lib/company-claim-proof";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

type ClaimDraft = {
  selectedCompanySlug: string;
  companyName: string;
  isCustomCompany: boolean;
  contactName: string;
  titleRole: string;
  workEmail: string;
  mobilePhone: string;
  officialRegNo: string;
  edaLicenseNo: string;
  websiteUrl: string;
  proofDocumentName: string;
  proofDocumentSize: string;
  documentationNote: string;
  declaredAuthority: boolean;
};

const DEFAULT_DRAFT: ClaimDraft = {
  selectedCompanySlug: "",
  companyName: "",
  isCustomCompany: false,
  contactName: "",
  titleRole: "",
  workEmail: "",
  mobilePhone: "",
  officialRegNo: "",
  edaLicenseNo: "",
  websiteUrl: "",
  proofDocumentName: "",
  proofDocumentSize: "",
  documentationNote: "",
  declaredAuthority: false,
};

/** True when the id token says the user signed in through Google, which verifies addresses itself. */
function signedInWithGoogle(claims: Record<string, unknown>): boolean {
  const username = typeof claims["cognito:username"] === "string" ? claims["cognito:username"] : "";
  if (/^google_/i.test(username)) return true;
  const raw = claims.identities;
  const list = typeof raw === "string" ? (() => { try { return JSON.parse(raw) as unknown; } catch { return null; } })() : raw;
  if (!Array.isArray(list)) return false;
  return list.some((entry) => /google/i.test(String((entry as { providerName?: unknown })?.providerName ?? "")));
}

/**
 * Whether the signed-in account's email address is confirmed, from the stored Cognito id token.
 * null means the page cannot tell (no stored token, or a token without the claim); the page then
 * keeps the form available rather than blocking a legitimate representative.
 */
function readEmailVerified(): boolean | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(COGNITO_SESSION_KEY);
    if (!raw) return null;
    const idToken = (JSON.parse(raw) as { idToken?: unknown }).idToken;
    if (typeof idToken !== "string") return null;
    const part = idToken.split(".")[1];
    if (!part) return null;
    const base64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const json = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
    const claims = JSON.parse(json) as { email_verified?: unknown } & Record<string, unknown>;
    if (claims.email_verified === true) return true;
    // A federated Google sign-in was already verified by Google, but Cognito does not copy that into
    // email_verified for federated users: the claim arrives false and the account never receives a
    // confirmation email. Trust the provider rather than telling the representative to open a mail
    // that was never sent.
    if (signedInWithGoogle(claims)) return true;
    if (claims.email_verified === false) return false;
    return null;
  } catch {
    return null;
  }
}

export default function IndustryContributionNetwork() {
  const { t } = useLanguage();
  const { session, isAuthenticated, signInWithGoogle } = usePatientAuth();
  const [claimDraft, setClaimDraft] = useState<ClaimDraft>(DEFAULT_DRAFT);
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [emailVerified, setEmailVerified] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingStamp, setPendingStamp] = useState<{ claimId: string; error: string } | null>(null);
  const [retryingStamp, setRetryingStamp] = useState(false);

  useEffect(() => {
    setEmailVerified(readEmailVerified());
  }, [session?.access_token, isAuthenticated]);

  // Company searchable picker state
  const [companyList, setCompanyList] = useState<Array<{ company_name: string; company_slug: string }>>([]);
  const [companySearchQuery, setCompanySearchQuery] = useState("");
  const [isPickerOpen, setIsPickerOpen] = useState(false);

  useEffect(() => {
    // Fetch available companies from directory RPC or dataset fallback
    void fetchCompanyDirectoryPage({ query: null, limit: 200, offset: 0 })
      .then((rows) => {
        if (Array.isArray(rows) && rows.length > 0) {
          const mapped = rows.map((r) => ({
            company_name: r.company_name || r.canonical_name || "Company",
            company_slug: r.company_slug || r.id || "slug",
          }));
          setCompanyList(mapped);
        }
      })
      .catch(() => {
        // Fallback default top companies
        setCompanyList([
          { company_name: "SOUL PHARMA", company_slug: "soul-pharma" },
          { company_name: "Amoun Pharmaceutical Co.", company_slug: "amoun" },
          { company_name: "GSK (GlaxoSmithKline)", company_slug: "gsk" },
          { company_name: "Novartis", company_slug: "novartis" },
          { company_name: "Sanofi", company_slug: "sanofi" },
          { company_name: "Merck KGaA", company_slug: "merck" },
          { company_name: "EVA Pharma", company_slug: "eva-pharma" },
          { company_name: "Apex Pharma", company_slug: "apex-pharma" },
          { company_name: "Hikma Pharmaceuticals", company_slug: "hikma" },
          { company_name: "Sigma Pharmaceutical Industries", company_slug: "sigma" },
        ]);
      });
  }, []);

  const filteredCompanies = useMemo(() => {
    if (!companySearchQuery.trim()) return companyList.slice(0, 50);
    const q = companySearchQuery.toLowerCase();
    return companyList.filter((c) => c.company_name.toLowerCase().includes(q)).slice(0, 50);
  }, [companyList, companySearchQuery]);

  const handleSelectCompany = (comp: { company_name: string; company_slug: string }) => {
    setClaimDraft((prev) => ({
      ...prev,
      selectedCompanySlug: comp.company_slug,
      companyName: comp.company_name,
      isCustomCompany: false,
    }));
    setIsPickerOpen(false);
  };

  const handleSelectCustomNewCompany = () => {
    setClaimDraft((prev) => ({
      ...prev,
      selectedCompanySlug: "new_custom_company",
      companyName: "",
      isCustomCompany: true,
    }));
    setIsPickerOpen(false);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const sizeMb = (file.size / (1024 * 1024)).toFixed(2);
      setProofFile(file);
      setClaimDraft((prev) => ({
        ...prev,
        proofDocumentName: file.name,
        proofDocumentSize: `${sizeMb} MB`,
      }));
    }
  };

  function clearProof() {
    setProofFile(null);
    setClaimDraft((prev) => ({ ...prev, proofDocumentName: "", proofDocumentSize: "" }));
  }

  function claimErrorMessage(err: unknown): string {
    const code = err instanceof Error ? err.message : "";
    if (code.includes("PROOF_REQUIRED")) {
      return t(
        "Upload a proof document before submitting. Nothing was saved.",
        "ارفع وثيقة الإثبات قبل الإرسال. لم يُحفظ شيء.",
      );
    }
    if (code.includes("PROOF_NOT_STORED")) {
      const reason = code.split("PROOF_NOT_STORED:")[1]?.trim();
      const base = t(
        "The proof document was not stored, so the claim was not submitted.",
        "لم تُحفظ وثيقة الإثبات، لذلك لم يُرسل الطلب.",
      );
      return reason ? `${base} ${t("Reason", "السبب")}: ${reason}` : base;
    }
    return err instanceof Error ? err.message : t("Failed to submit claim.", "تعذر إرسال الطلب.");
  }

  // The claim is stored in the AWS database and a reviewer can already read it
  // through the admin queue, so there is nothing left to grant afterwards.
  async function applyReviewerAccess(_claimId: string): Promise<boolean> {
    setPendingStamp(null);
    return true;
  }

  const retryReviewerAccess = async () => {
    if (!pendingStamp || retryingStamp || saving) return;
    setRetryingStamp(true);
    setError(null);
    try {
      if (await applyReviewerAccess(pendingStamp.claimId)) {
        setMessage(
          t(
            "Your company representative claim has been submitted to the platform administration for verification. A MedS Hub administrator reviews it by hand and will email you if anything is needed.",
            "تم إرسال طلب توثيق ممثل الشركة إلى إدارة المنصة للمراجعة. ويراجع أحد مديري MedS Hub الطلب يدويًا، وسيراسلك على البريد إذا احتاج أي شيء."
          ),
        );
      }
    } finally {
      setRetryingStamp(false);
    }
  };

  const handleClaimSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || retryingStamp) return;

    if (pendingStamp) {
      setError(
        t(
          "Your previous claim is already saved. Retry applying reviewer access above instead of submitting again.",
          "طلبك السابق محفوظ بالفعل. أعد محاولة تطبيق صلاحية المراجعة أعلاه بدلاً من الإرسال مرة أخرى.",
        ),
      );
      return;
    }

    if (!claimDraft.companyName.trim()) {
      setError(t("Please select or enter your company name.", "برجاء اختيار أو إدخال اسم الشركة."));
      return;
    }

    if (!claimDraft.mobilePhone.trim()) {
      setError(t("Please enter a contact phone/mobile number.", "برجاء إدخال رقم الهاتف/المحمول للتواصل."));
      return;
    }

    if (!claimDraft.declaredAuthority) {
      setError(
        t(
          "You must declare authority as an authorized representative of the pharmaceutical entity.",
          "يجب أن تقر بتفويضك كممثل معتمد للمنشأة الدوائية."
        )
      );
      return;
    }

    const workEmail = (claimDraft.workEmail || session?.user?.email || "").trim().toLowerCase();
    const claimSlug = (claimDraft.selectedCompanySlug && claimDraft.selectedCompanySlug !== "new_custom_company")
      ? claimDraft.selectedCompanySlug
      : claimDraft.companyName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "company";

    const claimRecord = {
      id: `claim_${Date.now()}`,
      company_slug: claimSlug,
      company_name: claimDraft.companyName,
      proposed_company_name: claimDraft.companyName,
      company_type: "pharmaceutical_manufacturer",
      work_email: workEmail,
      user_email: workEmail,
      user_id: session?.user?.id || null,
      mobile_phone: claimDraft.mobilePhone,
      role_title: claimDraft.titleRole || "Company Representative",
      website: claimDraft.websiteUrl,
      notes: claimDraft.documentationNote,
      status: "pending",
      is_approved: false,
      verification_score: 50,
      requested_by: session?.user?.id || workEmail,
      created_at: new Date().toISOString(),
    };

    const persistClaim = async (): Promise<boolean> => {
      if (!proofFile) throw new Error("PROOF_REQUIRED");
      const uploaded = await uploadClaimProof(proofFile);
      const saved = await submitCompanyClaim({
        ...claimRecord,
        proof_file_id: uploaded.fileId,
        proof_file_name: uploaded.filename,
      });
      if (!claimSubmitSucceeded(saved)) {
        throw new Error(
          t(
            "Your claim was not saved on the server, so reviewers cannot see it yet. Nothing was recorded; try again.",
            "لم يُحفظ الطلب على الخادم، لذلك لا يراه المراجعون بعد. لم يُسجَّل شيء؛ أعد المحاولة.",
          ),
        );
      }
      setProofFile(null);
      // The claim is saved with claimant-only access. Reviewer access is added by the
      // workspace function; if that fails the claim still exists and can be retried.
      return applyReviewerAccess(saved.claim.id || "");
    };

    if (!isAuthenticated) {
      setError(
        t(
          "Sign in before submitting a claim. Nothing was sent.",
          "سجّل الدخول قبل إرسال الطلب. لم يُرسل شيء."
        )
      );
      return;
    }

    setSaving(true);
    setError(null);
    setMessage(null);

    try {
      const stamped = await persistClaim();
      if (stamped) {
        setMessage(
          t(
            "Your company representative claim has been submitted to the platform administration for verification. A MedS Hub administrator reviews it by hand and will email you if anything is needed.",
            "تم إرسال طلب توثيق ممثل الشركة إلى إدارة المنصة للمراجعة. ويراجع أحد مديري MedS Hub الطلب يدويًا، وسيراسلك على البريد إذا احتاج أي شيء."
          )
        );
      }
      setClaimDraft(DEFAULT_DRAFT);
    } catch (err: unknown) {
      setError(claimErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="container mx-auto max-w-4xl px-4 py-10">
      <div className="mb-8 space-y-2 text-center md:text-left">
        <Badge className="bg-emerald-600/90 text-white font-bold mb-2">
          {t("Industry & Brand Representative Portal", "بوابة ممثلي الشركات والشركات الدوائية")}
        </Badge>
        <h1 className="text-3xl font-extrabold tracking-tight">
          {t("Pharmaceutical Company Representative Registration", "تسجيل ممثل معتمد لشركة دوائية")}
        </h1>
        <p className="text-sm text-muted-foreground max-w-2xl">
          {t(
            "Official registration portal for pharmaceutical manufacturers, brand owners, and toll manufacturing representatives to manage brand portfolios, upload authority verification documents, and publish verified updates.",
            "البوابة الرسمية لمصنعي الأدوية ومملوكي العلامات التجارية لإدارة سجلات المنتجات، تقديم وثائق التوثيق الرسمية، ونشر التحديثات المعتمدة."
          )}
        </p>
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        <Button asChild variant="outline">
          <a href="/industry/pricing">{t("Company listing pricing", "أسعار إدراج الشركات")}</a>
        </Button>
        <Button asChild variant="outline">
          <a href="/industry/eptts">{t("EPTTS CSV workshop", "ورشة ملفات التتبع الدوائي CSV")}</a>
        </Button>
      </div>
      <Card id="participate" className="border-emerald-500/20 shadow-xl overflow-hidden">
        <CardHeader className="bg-gradient-to-r from-emerald-600 via-teal-600 to-cyan-700 text-white p-6">
          <CardTitle className="text-xl flex items-center gap-2">
            <BuildingComplex className="h-6 w-6 text-emerald-200" />
            {t("Representative Authorization Application", "طلب توثيق وملاءمة ممثل شركة")}
          </CardTitle>
          <CardDescription className="text-emerald-100 text-xs mt-1">
            {t(
              "Please select your company, upload verification documents, and provide representative contact details.",
              "يرجى تحديد الشركة الدوائية، تحميل وثائق التفويض، وإدخال بيانات التواصل مع الممثل."
            )}
          </CardDescription>
        </CardHeader>

        <CardContent className="p-6 space-y-6">
          {error && (
            <Alert variant="destructive">
              <CircleExclamationPoint className="h-4 w-4" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {message && (
            <Alert className="border-emerald-500/40 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100">
              <CircleCheck className="h-4 w-4 text-emerald-600" />
              <AlertDescription>{message}</AlertDescription>
            </Alert>
          )}

          {pendingStamp && (
            <Alert variant="destructive">
              <CircleExclamationPoint className="h-4 w-4" />
              <AlertDescription className="space-y-2">
                <p>
                  {t(
                    "Your claim was saved, but reviewers cannot see it yet because reviewer access was not applied. Do not submit it again; retry instead.",
                    "تم حفظ طلبك، لكن المراجعين لا يستطيعون رؤيته بعد لأن صلاحية المراجعة لم تُطبّق. لا ترسله مرة أخرى، بل أعد المحاولة.",
                  )}
                </p>
                {pendingStamp.error && <p className="text-xs">{pendingStamp.error}</p>}
                <Button type="button" size="sm" variant="outline" disabled={retryingStamp} onClick={retryReviewerAccess}>
                  {retryingStamp ? t("Retrying…", "جارٍ إعادة المحاولة…") : t("Retry", "إعادة المحاولة")}
                </Button>
              </AlertDescription>
            </Alert>
          )}

          {!isAuthenticated ? (
            <div className="space-y-4 rounded-2xl border border-emerald-500/30 bg-emerald-50/60 p-5 dark:bg-emerald-950/30">
              <h3 className="flex items-center gap-2 text-sm font-bold text-foreground">
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
                {t("Sign in to claim your company profile", "سجّل الدخول لطلب توثيق ملف شركتك")}
              </h3>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t(
                  "A claim belongs to an account, so the form opens once you are signed in. If you do not have a representative account yet: create one with your official work email, open the confirmation email we send you, then come back to this page. You will arrive signed in and the form will be open.",
                  "طلب التوثيق مرتبط بحساب، لذلك يفتح النموذج بعد تسجيل الدخول. إن لم يكن لديك حساب ممثل: أنشئ حسابًا ببريد العمل الرسمي، وافتح رسالة التأكيد التي نرسلها، ثم عد إلى هذه الصفحة. ستصل مسجلًا والنموذج مفتوح."
                )}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  onClick={() => void signInWithGoogle("/industry")}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl"
                >
                  {t("Continue with Google", "المتابعة بحساب Google")}
                </Button>
                <Button asChild variant="outline">
                  <a href="/login">{t("Sign in or create an account", "تسجيل الدخول أو إنشاء حساب")}</a>
                </Button>
              </div>
            </div>
          ) : emailVerified === false ? (
            <div className="space-y-3 rounded-2xl border border-amber-500/40 bg-amber-50/70 p-5 dark:bg-amber-950/30">
              <h3 className="flex items-center gap-2 text-sm font-bold text-foreground">
                <Mail className="h-4 w-4 text-amber-600" />
                {t("Confirm your email address first", "أكّد بريدك الإلكتروني أولًا")}
              </h3>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t(
                  "You are signed in, but this account's email address is not confirmed yet. Open the confirmation email we sent when the account was created, then reload this page. The claim form opens once the address is confirmed.",
                  "أنت مسجل الدخول، لكن بريد هذا الحساب غير مؤكد بعد. افتح رسالة التأكيد التي أرسلناها عند إنشاء الحساب، ثم أعد تحميل هذه الصفحة. يفتح نموذج التوثيق بعد تأكيد البريد."
                )}
              </p>
            </div>
          ) : (
          <form onSubmit={handleClaimSubmit} className="space-y-6">
            {/* 1. SEARCHABLE COMPANY PICKER WITH ADD NEW OPTION */}
            <div className="space-y-2">
              <Label className="text-sm font-bold flex items-center gap-2 text-foreground">
                <BuildingComplex className="h-4 w-4 text-emerald-600" />
                {t("Pharmaceutical Company", "الشركة الدوائية / المنشأة المصنعة")} *
              </Label>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setIsPickerOpen(!isPickerOpen)}
                  className="w-full flex items-center justify-between px-4 py-3 border rounded-xl bg-card hover:bg-accent/40 text-left transition-colors"
                >
                  <span className="font-semibold text-sm">
                    {claimDraft.companyName
                      ? claimDraft.isCustomCompany
                        ? `✨ Custom: ${claimDraft.companyName}`
                        : claimDraft.companyName
                      : t("-- Select or Search Company --", "-- اختر أو ابحث عن اسم الشركة --")}
                  </span>
                  <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" />
                </button>

                {isPickerOpen && (
                  <div className="absolute z-50 left-0 right-0 mt-2 bg-popover border border-emerald-500/20 rounded-xl shadow-2xl overflow-hidden p-2 space-y-2">
                    <div className="relative">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                      <Input
                        value={companySearchQuery}
                        onChange={(e) => setCompanySearchQuery(e.target.value)}
                        placeholder={t("Type company name to filter…", "اكتب اسم الشركة للتصفية…")}
                        className="pl-9 pr-4 py-2 rounded-lg text-xs"
                        autoFocus
                      />
                    </div>

                    <div className="max-h-60 overflow-y-auto space-y-1 pr-1">
                      {/* ADD NEW COMPANY BUTTON */}
                      <button
                        type="button"
                        onClick={handleSelectCustomNewCompany}
                        className="w-full flex items-center gap-2 p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 text-emerald-800 dark:text-emerald-200 text-xs font-bold text-left transition-colors border border-emerald-200 dark:border-emerald-800"
                      >
                        <Plus className="h-4 w-4 shrink-0 text-emerald-600" />
                        <span>{t("+ Add New Company (Not in directory)", "+ إضافة شركة جديدة (غير مدرجة بالدليل)")}</span>
                      </button>

                      {filteredCompanies.map((comp) => (
                        <button
                          key={comp.company_slug}
                          type="button"
                          onClick={() => handleSelectCompany(comp)}
                          className="w-full text-left p-2 rounded-lg hover:bg-accent text-xs font-medium transition-colors flex items-center justify-between"
                        >
                          <span>{comp.company_name}</span>
                          {claimDraft.companyName === comp.company_name && (
                            <CircleCheck className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                          )}
                        </button>
                      ))}

                      {filteredCompanies.length === 0 && (
                        <p className="text-xs text-muted-foreground text-center py-3">
                          {t("No matching company found in catalog.", "لم يتم العثور على شركة مطابقة.")}
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* INPUT FIELD WHEN "ADD NEW COMPANY" IS SELECTED */}
              {claimDraft.isCustomCompany && (
                <div className="pt-2 animate-in fade-in slide-in-from-top-2 duration-200">
                  <Label className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
                    {t("Enter New Company Name", "اسم الشركة الجديدة")} *
                  </Label>
                  <Input
                    value={claimDraft.companyName}
                    onChange={(e) => setClaimDraft({ ...claimDraft, companyName: e.target.value })}
                    placeholder="e.g. Soul Pharma Advanced Biotech"
                    className="rounded-xl border-emerald-500/40 mt-1"
                    required
                  />
                </div>
              )}
            </div>

            {/* 2. REPRESENTATIVE IDENTITY & PHONE NUMBER */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-t pt-4">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">{t("Representative Full Name", "اسم الممثل بالكامل")} *</Label>
                <div className="relative">
                  <User className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    value={claimDraft.contactName}
                    onChange={(e) => setClaimDraft({ ...claimDraft, contactName: e.target.value })}
                    placeholder="e.g. Dr. Mina Sami"
                    className="pl-9 rounded-xl"
                    required
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">{t("Title / Job Role", "المسمى الوظيفي / الصفة")} *</Label>
                <Input
                  value={claimDraft.titleRole}
                  onChange={(e) => setClaimDraft({ ...claimDraft, titleRole: e.target.value })}
                  placeholder="e.g. Chief Executive Officer / Regulatory Affairs Manager"
                  className="rounded-xl"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">{t("Official Work Email", "البريد الإلكتروني المهني")} *</Label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    type="email"
                    value={claimDraft.workEmail}
                    onChange={(e) => setClaimDraft({ ...claimDraft, workEmail: e.target.value })}
                    placeholder="rep@company.com"
                    className="pl-9 rounded-xl"
                    required
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                  <Phone className="h-3.5 w-3.5" />
                  {t("Contact Mobile / Phone Number", "رقم الهاتف المحمول للتواصل المباشر")} *
                </Label>
                <div className="relative">
                  <Phone className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-emerald-600" />
                  <Input
                    type="tel"
                    value={claimDraft.mobilePhone}
                    onChange={(e) => setClaimDraft({ ...claimDraft, mobilePhone: e.target.value })}
                    placeholder="+20 100 000 0000"
                    className="pl-9 rounded-xl border-emerald-500/30"
                    required
                  />
                </div>
              </div>
            </div>

            {/* 3. DOCUMENT UPLOAD (PROOF OF RELATION TO COMPANY) */}
            <div className="space-y-2 border-t pt-4">
              <Label className="text-xs font-bold flex items-center gap-2">
                <CloudUpload className="h-4 w-4 text-emerald-600" />
                {t("Upload Proof of Authorization Document", "تحميل وثيقة إثبات التفويض أو الصفة بالشركة")} *
              </Label>
              <p className="text-[11px] text-muted-foreground">
                {t(
                  "Upload Commercial Register, EDA Authorization Letter, Company ID badge, or Official Power of Attorney (PDF, PNG, JPG, DOCX).",
                  "أرفق صورة السجل التجاري، ترخيص السجل، بطاقة الشركة، أو خطاب تفويض رسمي من الشركة (PDF, PNG, JPG)."
                )}
              </p>

              <div className="border-2 border-dashed border-emerald-500/30 hover:border-emerald-500 rounded-2xl p-6 text-center bg-slate-50/50 dark:bg-slate-900/40 transition-colors">
                {claimDraft.proofDocumentName ? (
                  <div className="flex items-center justify-between bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 p-3 rounded-xl">
                    <div className="flex items-center gap-3">
                      <Paperclip className="h-5 w-5 text-emerald-600" />
                      <div className="text-left">
                        <p className="text-xs font-bold text-emerald-900 dark:text-emerald-100">{claimDraft.proofDocumentName}</p>
                        <p className="text-[10px] text-emerald-700 dark:text-emerald-300">{claimDraft.proofDocumentSize}</p>
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={clearProof}
                      className="text-destructive h-7 w-7 p-0"
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                ) : (
                  <label className="cursor-pointer flex flex-col items-center justify-center space-y-2">
                    <CloudUpload className="h-8 w-8 text-emerald-600 animate-bounce" />
                    <span className="text-xs font-bold text-foreground">
                      {t("Click to choose document file or drag & drop here", "اضغط لاختيار ملف الوثيقة أو اسحبه هنا")}
                    </span>
                    <span className="text-[10px] text-muted-foreground">PDF, PNG, JPG or DOCX (Max 10 MB)</span>
                    <input
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg,.docx"
                      onChange={handleFileUpload}
                      className="hidden"
                    />
                  </label>
                )}
              </div>
            </div>

            {/* 4. OPTIONAL LICENSES & NOTES */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-t pt-4">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">{t("Commercial Reg / EDA License No.", "رقم السجل التجاري / الترخيص (اختياري)")}</Label>
                <Input
                  value={claimDraft.officialRegNo}
                  onChange={(e) => setClaimDraft({ ...claimDraft, officialRegNo: e.target.value })}
                  placeholder="e.g. CR-884920"
                  className="rounded-xl"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">{t("Official Website URL", "الموقع الإلكتروني للشركة (اختياري)")}</Label>
                <Input
                  type="url"
                  value={claimDraft.websiteUrl}
                  onChange={(e) => setClaimDraft({ ...claimDraft, websiteUrl: e.target.value })}
                  placeholder="https://company.com"
                  className="rounded-xl"
                />
              </div>
            </div>

            {/* AUTHORITY DECLARATION */}
            <div className="flex items-start gap-3 border-t pt-4">
                            {/* Not `required`: the browser would block submit with its own bubble and this form's
                  translated message would never show. handleClaimSubmit checks declaredAuthority itself. */}
              <input
                type="checkbox"
                id="authority_declaration"
                checked={claimDraft.declaredAuthority}
                onChange={(e) => setClaimDraft({ ...claimDraft, declaredAuthority: e.target.checked })}
                className="mt-0.5 h-4 w-4 rounded border-emerald-500 text-emerald-600 focus:ring-emerald-500"
              />
              <label htmlFor="authority_declaration" className="text-xs leading-relaxed text-muted-foreground">
                {t(
                  "I hereby declare that I am an official authorized representative/CEO of this pharmaceutical entity, and the provided documents and contact information are authentic.",
                  "أقر بموجبه بأنني ممثل معتمد/رئيس تنفيذي رسمي لهذه المنشأة الدوائية، وأن الوثائق وبيانات التواصل المقدمة صحيحة وموثوقة."
                )}
              </label>
            </div>

            <Button
              type="submit"
              disabled={saving || retryingStamp || Boolean(pendingStamp)}
              className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3 rounded-xl shadow-lg transition-all duration-200"
            >
              {saving ? t("Submitting Application…", "جاري إرسال الطلب…") : t("Submit Representative Application →", "إرسال طلب توثيق ممثل الشركة ←")}
            </Button>
          </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
