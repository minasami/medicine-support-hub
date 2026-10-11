// Staging-only harness: real component, SDK and service; no embedded credentials.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { account } from "../lib/appwrite";
import { CompanyCrm } from "../components/company-crm";

function LiveFixture() {
  const [userId, setUserId] = useState("");
  const [companyId, setCompanyId] = useState("crm_test_company_a");
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function connect() {
    setBusy(true);
    setError("");
    try {
      try { await account.get(); }
      catch { await account.createAnonymousSession(); }
      setUserId((await account.get()).$id);
    } catch (e) { setError(e instanceof Error ? e.message : "Session failed."); }
    finally { setBusy(false); }
  }
  async function disconnect() {
    setBusy(true);
    try { await account.deleteSession("current"); setUserId(""); }
    catch (e) { setError(e instanceof Error ? e.message : "Sign out failed."); }
    finally { setBusy(false); }
  }
  return <main className="mx-auto max-w-6xl space-y-4 p-4">
    <h1 className="text-2xl font-semibold">CRM live staging checks</h1>
    <p>Disposable synthetic test access. Connect, provision the displayed test user through the staging operator, then reload CRM access.</p>
    {error && <p role="alert">{error}</p>}
    <div className="flex flex-wrap gap-3">
      <button className="rounded border p-2" disabled={busy || !!userId} onClick={connect}>Connect disposable test session</button>
      {userId && <>
        <button className="rounded border p-2" disabled={busy} onClick={disconnect}>Sign out test session</button>
        <button className="rounded border p-2" onClick={() => setRevision(n => n + 1)}>Reload CRM access</button>
        <button className="rounded border p-2" onClick={() => setCompanyId(id => id === "crm_test_company_a" ? "crm_test_company_b" : "crm_test_company_a")}>Switch test company</button>
      </>}
    </div>
    {userId && <><p>Test user: <code data-testid="test-user-id">{userId}</code></p><p>Selected company: {companyId}</p>
      <CompanyCrm key={`${userId}:${companyId}:${revision}`} companyId={companyId} /></>}
  </main>;
}
createRoot(document.getElementById("root")!).render(<LiveFixture />);
