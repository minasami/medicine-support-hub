import { useEffect, useState } from "react";
import { CompanyDistributionManager } from "@/components/company-distribution-manager";
import { CompanyCrm } from "@/components/company-crm";
import { companyCrmEnabled } from "@/lib/company-crm";
import { Button } from "@/components/ui/button";
import { usePatientAuth } from "@/lib/patient-auth";
import { partnerRequest, partnerServiceEnabled, type PartnerCompany, type PartnerPending, type PartnerInbox } from "@/lib/partner-service";

export default function PartnerWorkspace() {
  const { session, isAuthenticated } = usePatientAuth();
  return <PartnerWorkspaceContent key={`${session?.user?.id || "anonymous"}:${isAuthenticated}`} />;
}

function PartnerWorkspaceContent() {
  const { isAuthenticated, session } = usePatientAuth();
  const [companies, setCompanies] = useState<PartnerCompany[]>([]);
  const [selected, setSelected] = useState("");
  const [pending, setPending] = useState<PartnerPending>({ availability: [], representatives: [] });
  const [inbox, setInbox] = useState<PartnerInbox>({ messages: [] });
  const [recordsCompany, setRecordsCompany] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    let active = true;
    setCompanies([]); setSelected(""); setPending({ availability: [], representatives: [] }); setInbox({ messages: [] });
    if (!partnerServiceEnabled || !isAuthenticated) return;
    setLoading(true); setError("");
    void partnerRequest<{ companies: PartnerCompany[] }>("list_my_companies").then(result => {
      if (active) { setCompanies(result.companies); setSelected(result.companies[0]?.id || ""); }
    }).catch(e => { if (active) setError(e instanceof Error ? e.message : "Could not load partner workspace."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [isAuthenticated, session?.user?.id]);

  useEffect(() => {
    let active = true;
    setPending({ availability: [], representatives: [] }); setInbox({ messages: [] }); setRecordsCompany("");
    if (!selected) return;
    setLoading(true); setError("");
    void Promise.all([
      partnerRequest<PartnerPending>("list_pending", { company_profile_id: selected }),
      partnerRequest<PartnerInbox>("list_inbox", { company_profile_id: selected }),
    ]).then(([p, i]) => { if (active) { setPending(p); setInbox(i); setRecordsCompany(selected); } })
      .catch(e => { if (active) setError(e instanceof Error ? e.message : "Could not load partner records."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [selected, refresh]);

  if (!partnerServiceEnabled) return <main className="container max-w-3xl py-10"><h1 className="text-2xl font-bold">Partner services</h1><p className="mt-4">Partner services are being prepared. Availability submissions are not open yet.</p></main>;
  if (!isAuthenticated) return <main className="container max-w-3xl py-10"><h1 className="text-2xl font-bold">Partner workspace</h1><p className="my-4">Sign in with your verified company account.</p><Button asChild><a href="/account?next=%2Fpartner-workspace">Sign in</a></Button></main>;
  return <main className="container max-w-5xl space-y-6 py-10">
    <a href="/partner-review" className="text-sm underline">Reviewer queue</a>
    <div><h1 className="text-3xl font-bold">Partner workspace</h1><p className="mt-2 text-muted-foreground">Submit distribution updates for review and follow incoming enquiries.</p></div>
    {error && <p role="alert" className="rounded-lg border p-4">{error}</p>}
    {loading && <p role="status">Loading partner records...</p>}
    {!!companies.length && <label className="block">Company<select className="ml-3 rounded border p-2" value={selected} onChange={e => setSelected(e.target.value)}>{companies.map(c => <option key={c.id} value={c.id}>{c.display_name}</option>)}</select></label>}
    {!loading && !error && !companies.length && <p>No verified partner team is linked to your account yet.</p>}
    {selected && <Button variant="outline" onClick={() => setRefresh(value => value + 1)} disabled={loading}>Refresh records</Button>}
    {selected && companyCrmEnabled && <CompanyCrm key={`${session?.user?.id}:${selected}`} companyId={selected} />}
    {selected && <CompanyDistributionManager key={selected} companies={companies.filter(c => c.id === selected)} />}
    {selected && recordsCompany === selected && <section className="space-y-3"><h2 className="text-xl font-semibold">Awaiting review</h2><p className="text-sm text-muted-foreground">Showing up to 25 availability updates and 25 representatives. Use Refresh records after saving an update.</p>
      {[...pending.availability, ...pending.representatives].map(row => <div key={String(row.id)} className="rounded-lg border p-3">{String(row.medicine_name || row.full_name || "Submission")}<span className="ml-3 text-sm text-muted-foreground">Pending · Reference: {String(row.id)}</span></div>)}
      {!loading && !error && !pending.availability.length && !pending.representatives.length && <p>No pending submissions.</p>}
    </section>}
    {selected && recordsCompany === selected && <section className="space-y-3"><h2 className="text-xl font-semibold">Company enquiries</h2><p className="text-sm text-muted-foreground">Latest 25 enquiries. Open a conversation to reply or update its status.</p>
      {inbox.messages.map(message => <article key={message.id} className="rounded-lg border p-4"><h3 className="font-semibold">{message.subject}</h3><p className="mt-2 whitespace-pre-wrap">{message.body}</p><p className="mt-2 text-sm text-muted-foreground">{message.status} · Reference: {message.id}</p><Button asChild variant="outline" className="mt-3"><a href={`/partner-enquiries/${encodeURIComponent(message.id)}`}>Open conversation</a></Button></article>)}
      {!loading && !error && !inbox.messages.length && <p>No enquiries received.</p>}
    </section>}
  </main>;
}

