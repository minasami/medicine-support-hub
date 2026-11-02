import { useEffect, useMemo, useState } from "react";
import { useParams } from "wouter";
import { useLanguage } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { actorFor, canChat, isQuoteValid, nextStatuses, validateQuoteInput, type RequestStatus } from "@/lib/marketplace/rules";
import {
  acceptQuote, declineQuote, getRequest, listMessages, me, myProvider, parseTimeline, quotesFor, sendMessage, sendQuote,
  subscribeMessages, transition, type MessageDoc, type ProviderDoc, type QuoteDoc, type RequestDoc,
} from "@/lib/marketplace/api";
import { MarketDisclaimer, ReportButton, StatusTimeline, useCategoryLabel, useStatusLabel } from "./shared";

export default function RequestDetail() {
  const { id } = useParams<{ id: string }>();
  const { t } = useLanguage();
  const cat = useCategoryLabel();
  const st = useStatusLabel();
  const [uid, setUid] = useState("");
  const [isAdmin, setIsAdmin] = useState(false);
  const [req, setReq] = useState<RequestDoc | null>(null);
  const [quotes, setQuotes] = useState<QuoteDoc[]>([]);
  const [provider, setProvider] = useState<ProviderDoc | null>(null);
  const [msgs, setMsgs] = useState<MessageDoc[]>([]);
  const [text, setText] = useState("");
  const [price, setPrice] = useState("");
  const [hours, setHours] = useState("24");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function reload() {
    if (!id) return;
    let r = await getRequest(id);
    const qs = await quotesFor(id).catch(() => [] as QuoteDoc[]);
    // Providers cannot write the buyer's request doc, so the buyer's client records "quoted" on first view.
    if (r.status === "requested" && qs.some((q) => q.status === "pending") && r.buyer_id === uid) {
      r = (await transition(r, "quoted", "system").catch(() => r)) as unknown as RequestDoc;
    }
    setReq(r);
    setQuotes(qs);
  }

  useEffect(() => {
    me()
      .then(async (u) => {
        setUid(u.id);
        setIsAdmin(u.isAdmin);
        setProvider(await myProvider(u.id).catch(() => null));
      })
      .catch((e) => setError(String(e.message || e)));
  }, []);
  useEffect(() => {
    if (uid) reload().catch((e) => setError(String(e.message || e)));
  }, [uid, id]);

  const quotedIds = useMemo(() => quotes.map((q) => q.provider_user_id), [quotes]);
  const chatAllowed = !!req && canChat(uid, req, quotedIds);
  const otherParty = req ? (uid === req.buyer_id ? req.accepted_provider_user_id || quotes[0]?.provider_user_id : req.buyer_id) : undefined;

  useEffect(() => {
    if (!id || !chatAllowed) return;
    listMessages(id).then(setMsgs).catch(() => {});
    const unsub = subscribeMessages(id, (doc) => setMsgs((cur) => (cur.some((m) => m.$id === doc.$id) ? cur : [...cur, doc])));
    return () => unsub();
  }, [id, chatAllowed]);

  if (error) return <p className="p-4 text-sm text-red-600">{error}</p>;
  if (!req) return <p className="p-4 text-sm">{t("Loading…", "جار التحميل…")}</p>;

  const actor = actorFor(uid, req, uid === req.accepted_provider_user_id ? uid : null, isAdmin);
  const actions = actor ? nextStatuses(req.status, actor).filter((s) => s !== "quoted" && s !== "accepted" && s !== "requested") : [];
  const iQuoted = quotes.some((q) => q.provider_user_id === uid);
  const canQuote = !!provider && !iQuoted && uid !== req.buyer_id && (req.status === "requested" || req.status === "quoted");

  async function run(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
      await reload();
    } catch (e) {
      setError(String((e as Error).message || e));
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4">
      <MarketDisclaimer />
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-xl font-bold">{cat(req.category)}</h1>
          <p className="text-sm text-muted-foreground">
            {req.city}{req.area ? ` · ${req.area}` : ""}{req.preferred_time ? ` · ${new Date(req.preferred_time).toLocaleString()}` : ""}
          </p>
        </div>
        <ReportButton type="request" id={req.$id} />
      </div>
      <p className="whitespace-pre-wrap text-sm">{req.description}</p>
      <StatusTimeline status={req.status} entries={parseTimeline(req)} />

      {actions.length > 0 && (
        <div className="flex gap-2">
          {actions.map((s: RequestStatus) => (
            <Button key={s} variant={s === "cancelled" ? "destructive" : "default"} size="sm" onClick={() => run(() => transition(req, s, actor!))}>
              {t("Mark as", "تحويل إلى")} {st(s)}
            </Button>
          ))}
        </div>
      )}

      <section className="space-y-2">
        <h2 className="font-semibold">{t("Quotes", "العروض")}</h2>
        {quotes.length === 0 && <p className="text-sm text-muted-foreground">{t("No quotes yet.", "لا توجد عروض بعد.")}</p>}
        {quotes.map((q) => {
          const valid = isQuoteValid(q);
          return (
            <div key={q.$id} className="rounded-md border p-2 text-sm">
              <div className="flex justify-between">
                <span className="font-medium">{q.price_egp} {t("EGP", "ج.م")}</span>
                <span className="text-xs">{q.status === "pending" && !valid ? t("expired", "منتهي") : q.status}</span>
              </div>
              {q.notes && <p>{q.notes}</p>}
              <p className="text-xs text-muted-foreground">{t("Valid until", "صالح حتى")} {new Date(q.valid_until).toLocaleString()}</p>
              {uid === req.buyer_id && valid && (req.status === "requested" || req.status === "quoted") && (
                <div className="mt-1 flex gap-2">
                  <Button size="sm" onClick={() => run(() => acceptQuote(req, q, quotes))}>{t("Accept", "قبول")}</Button>
                  <Button size="sm" variant="outline" onClick={() => run(() => declineQuote(q))}>{t("Decline", "رفض")}</Button>
                  <ReportButton type="quote" id={q.$id} />
                </div>
              )}
            </div>
          );
        })}
        {canQuote && provider && (
          <div className="space-y-2 rounded-md border p-2">
            <h3 className="text-sm font-medium">{t("Send a quote", "أرسل عرض سعر")}</h3>
            <div className="grid grid-cols-2 gap-2">
              <Input type="number" min={1} value={price} onChange={(e) => setPrice(e.target.value)} placeholder={t("Price (EGP)", "السعر (ج.م)")} />
              <Input type="number" min={1} value={hours} onChange={(e) => setHours(e.target.value)} placeholder={t("Valid for (hours)", "صالح لمدة (ساعات)")} />
            </div>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t("Notes (what's included)", "ملاحظات (ما المشمول)")} />
            <Button
              size="sm"
              onClick={() => {
                const input = { price_egp: Number(price), valid_hours: Number(hours), notes };
                const bad = validateQuoteInput(input);
                if (bad) return setError(t(`Check the ${bad}`, "راجع البيانات المدخلة"));
                run(() => sendQuote(provider, req, input));
              }}
            >
              {t("Send quote", "إرسال العرض")}
            </Button>
          </div>
        )}
      </section>

      {chatAllowed && otherParty && (
        <section className="space-y-2">
          <h2 className="font-semibold">{t("Messages", "الرسائل")}</h2>
          <div className="max-h-72 space-y-1 overflow-y-auto rounded-md border p-2 text-sm">
            {msgs.map((m) => (
              <div key={m.$id} className={m.sender_id === uid ? "text-end" : ""}>
                <span className={`inline-block rounded-lg px-2 py-1 ${m.sender_id === uid ? "bg-primary text-primary-foreground" : "bg-muted"}`}>{m.message}</span>
              </div>
            ))}
          </div>
          <div className="flex gap-2">
            <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={t("Write a message", "اكتب رسالة")} />
            <Button
              onClick={() =>
                text.trim() &&
                sendMessage(uid, req, otherParty, text.trim())
                  .then(() => setText(""))
                  .catch((e) => setError(String(e.message || e)))
              }
            >
              {t("Send", "إرسال")}
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
