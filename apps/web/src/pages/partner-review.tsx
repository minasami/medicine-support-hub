import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { usePatientAuth } from "@/lib/patient-auth";
import { partnerRequest, partnerServiceEnabled } from "@/lib/partner-service";

type RecordRow = {
  id: string; company_name: string; can_review: boolean; created_at: string;
  medicine_name?: string; full_name?: string; channel_name?: string;
  availability_status?: string; role_title?: string; country?: string; governorate?: string;
  city?: string; area?: string; source_url?: string; observed_at?: string;
  email: string; phone: string; whatsapp_phone: string;
};
type Queue = { records: RecordRow[]; next_cursor: string | null };
export default function PartnerReview() {
  const { isAuthenticated, session } = usePatientAuth();
  const [kind, setKind] = useState<"availability" | "representative">("availability");
  const [after, setAfter] = useState("");
  const [queue, setQueue] = useState<Queue>({ records: [], next_cursor: null });
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let active = true;
    setQueue({ records: [], next_cursor: null }); setError("");
    if (!partnerServiceEnabled || !isAuthenticated) return;
    setLoading(true);
    void partnerRequest<Queue>("list_review_queue", { kind, ...(after ? { after } : {}) })
      .then(result => { if (active) setQueue(result); })
      .catch(e => { if (active) setError(e instanceof Error ? e.message : "Could not load review queue."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [isAuthenticated, session?.user?.id, kind, after, refresh]);

  async function review(record: RecordRow, status: "approved" | "rejected") {
    setBusy(record.id); setError(""); setNotice("");
    try {
      const result = await partnerRequest<{ id: string; status: string }>("review", { kind, record_id: record.id, status });
      if (result.id !== record.id || result.status !== status) throw new Error("The decision could not be confirmed. Refresh the queue before retrying.");
      setNotice(`Submission ${status}. Reference: ${record.id}.`);
      setQueue(current => ({ ...current, records: current.records.filter(row => row.id !== record.id) }));
    } catch (e) { setError(e instanceof Error ? e.message : "Review could not be saved."); }
    finally { setBusy(""); }
  }

  if (!partnerServiceEnabled) return <main className="container max-w-4xl py-10"><h1 className="text-2xl font-bold">Partner review</h1><p className="mt-4">Partner services are not available yet.</p></main>;
  if (!isAuthenticated) return <main className="container max-w-4xl py-10"><h1 className="text-2xl font-bold">Partner review</h1><p className="my-4">Sign in with your reviewer account.</p><Button asChild><a href="/account?next=%2Fpartner-review">Sign in</a></Button></main>;
  return <main className="container max-w-4xl space-y-5 py-10">
    <h1 className="text-3xl font-bold">Partner review</h1>
    <p>Review company information before it appears publicly. Your own submissions require a different reviewer.</p>
    <div className="flex flex-wrap gap-3">
      <Button disabled={!!busy} variant={kind === "availability" ? "default" : "outline"} onClick={() => { setKind("availability"); setAfter(""); setNotice(""); }}>Availability updates</Button>
      <Button disabled={!!busy} variant={kind === "representative" ? "default" : "outline"} onClick={() => { setKind("representative"); setAfter(""); setNotice(""); }}>Representatives</Button>
      <Button variant="outline" disabled={loading || !!busy} onClick={() => setRefresh(value => value + 1)}>Refresh queue</Button>
    </div>
    {error && <p role="alert" className="rounded-lg border p-3">{error}</p>}
    {notice && <p role="status" className="rounded-lg border p-3">{notice}</p>}
    {loading && <p role="status">Loading pending submissions...</p>}
    {!loading && !error && !queue.records.length && <p>No pending submissions on this page.</p>}
    {queue.records.map(record => <article key={record.id} className="space-y-3 rounded-lg border p-5">
      <h2 className="text-xl font-semibold">{record.medicine_name || record.full_name}</h2>
      <p className="font-medium">{record.company_name}</p>
      <p>{[record.channel_name, record.availability_status?.replaceAll("_", " "), record.role_title].filter(Boolean).join(" · ")}</p>
      <p>{[record.area, record.city, record.governorate, record.country].filter(Boolean).join(", ")}</p>
      {record.observed_at && <p className="text-sm">Reported: {new Date(record.observed_at).toLocaleString()}</p>}
      {record.source_url && /^https?:\/\//i.test(record.source_url) && <a className="block underline" href={record.source_url} target="_blank" rel="noopener noreferrer">Open submitted source</a>}
      {(record.email || record.phone || record.whatsapp_phone) && <div className="rounded border p-3"><p className="text-sm font-semibold">Private contact details for review</p><p>{record.email}</p><p>{record.phone}</p>{record.whatsapp_phone && <p>WhatsApp: {record.whatsapp_phone}</p>}</div>}
      <p className="text-xs text-muted-foreground">Reference: {record.id}</p>
      {!record.can_review ? <p>A different reviewer must decide on your submission.</p> : <div className="flex gap-3"><Button disabled={!!busy} onClick={() => void review(record, "approved")}>Approve for publication</Button><Button disabled={!!busy} variant="outline" onClick={() => void review(record, "rejected")}>Reject</Button></div>}
    </article>)}
    <div className="flex gap-3">
      {after && <Button variant="outline" disabled={loading || !!busy} onClick={() => setAfter("")}>First page</Button>}
      {queue.next_cursor && <Button variant="outline" disabled={loading || !!busy} onClick={() => setAfter(queue.next_cursor || "")}>Next page</Button>}
    </div>
  </main>;
}

