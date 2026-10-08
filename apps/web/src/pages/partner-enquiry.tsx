import { useEffect, useRef, useState } from "react";
import { useRoute } from "wouter";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { usePatientAuth } from "@/lib/patient-auth";
import { partnerRequest, partnerServiceEnabled } from "@/lib/partner-service";

type Thread = {
  enquiry: { id: string; subject: string; body: string; status: string; created_at: string; status_updated_at: string | null };
  can_manage_status: boolean;
  replies: { id: string; body: string; sender_role: string; created_at: string }[];
};
export default function PartnerEnquiry() {
  const [, params] = useRoute("/partner-enquiries/:id");
  const messageId = params?.id || "";
  const { isAuthenticated, session } = usePatientAuth();
  const scopeRef = useRef("");
  const [thread, setThread] = useState<Thread | null>(null);
  const [body, setBody] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let active = true;
    const scope = `${messageId}:${session?.user?.id || ""}:${isAuthenticated}`;
    if (scopeRef.current !== scope) {
      scopeRef.current = scope;
      setThread(null); setBody(""); setNotice("");
    }
    setError("");
    if (!isAuthenticated || !partnerServiceEnabled || !messageId) return;
    setLoading(true);
    void partnerRequest<Thread>("get_thread", { message_id: messageId }).then(result => {
      if (active) setThread(result);
    }).catch(e => { if (active) setError(e instanceof Error ? e.message : "Could not load enquiry."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [messageId, isAuthenticated, session?.user?.id, refresh]);

  async function reply(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await partnerRequest<{ id: string }>("reply", { message_id: messageId, body });
      if (!result.id) throw new Error("We could not confirm your reply was saved. Check the thread before submitting again.");
      setBody(""); setNotice(`Reply saved. Reference: ${result.id}.`); setRefresh(value => value + 1);
    } catch (e) { setError(e instanceof Error ? e.message : "Reply could not be saved."); }
    finally { setBusy(false); }
  }
  async function updateStatus(status: string) {
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await partnerRequest<{ id: string; status: string }>("set_enquiry_status", { message_id: messageId, status });
      if (result.id !== messageId || result.status !== status) throw new Error("We could not confirm the status change. Refresh the thread to check it.");
      setNotice("Enquiry status updated."); setRefresh(value => value + 1);
    } catch (e) { setError(e instanceof Error ? e.message : "Status could not be updated."); }
    finally { setBusy(false); }
  }

  if (!partnerServiceEnabled) return <main className="container max-w-3xl py-10"><h1 className="text-2xl font-bold">Partner enquiry</h1><p className="mt-4">Partner services are not available yet.</p></main>;
  if (!isAuthenticated) return <main className="container max-w-3xl py-10"><h1 className="text-2xl font-bold">Partner enquiry</h1><p className="my-4">Sign in to access your private enquiry.</p><Button asChild><a href={`/account?next=${encodeURIComponent("/partner-enquiries/" + messageId)}`}>Sign in</a></Button></main>;
  return <main className="container max-w-3xl space-y-5 py-10">
    <h1 className="text-3xl font-bold">Partner enquiry</h1>
    {error && <p role="alert" className="rounded-lg border p-3">{error}</p>}
    {notice && <p role="status" className="rounded-lg border p-3">{notice}</p>}
    {loading && <p role="status">Loading enquiry...</p>}
    <Button variant="outline" disabled={loading || busy} onClick={() => setRefresh(value => value + 1)}>Refresh conversation</Button>
    {thread && <>
      <article className="rounded-lg border p-5"><h2 className="text-xl font-semibold">{thread.enquiry.subject}</h2><p className="mt-3 whitespace-pre-wrap">{thread.enquiry.body}</p><p className="mt-3 text-sm text-muted-foreground">Status: {thread.enquiry.status.replaceAll("_", " ")} · Reference: {thread.enquiry.id}</p></article>
      <section className="space-y-3"><h2 className="text-xl font-semibold">Conversation</h2><p className="text-sm text-muted-foreground">Latest 50 replies. Refresh to check for new messages.</p>
        {thread.replies.map(reply => <article key={reply.id} className="rounded-lg border p-4"><p className="text-sm font-semibold">{reply.sender_role === "company" ? "Company team" : "Enquiry sender"}</p><p className="mt-2 whitespace-pre-wrap">{reply.body}</p><p className="mt-2 text-xs text-muted-foreground">{reply.created_at ? new Date(reply.created_at).toLocaleString() : ""}</p></article>)}
        {!thread.replies.length && <p>No replies yet.</p>}
      </section>
      {thread.can_manage_status && <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={busy || loading || thread.enquiry.status === "in_progress"} onClick={() => void updateStatus("in_progress")}>Mark in progress</Button><Button variant="outline" disabled={busy || loading || thread.enquiry.status === "resolved"} onClick={() => void updateStatus("resolved")}>Mark resolved</Button><Button variant="outline" disabled={busy || loading || thread.enquiry.status === "open"} onClick={() => void updateStatus("open")}>Reopen enquiry</Button></div>}
      {thread.enquiry.status === "resolved" ? <p>This enquiry is resolved. The company team can reopen it if more discussion is needed.</p> : <form onSubmit={reply} className="space-y-3"><label htmlFor="enquiry-reply" className="block font-semibold">Your reply</label><Textarea id="enquiry-reply" required maxLength={4000} value={body} onChange={event => setBody(event.target.value)} disabled={busy}/><Button disabled={busy || loading || !body.trim()}>{busy ? "Saving..." : "Send reply"}</Button></form>}
    </>}
  </main>;
}

