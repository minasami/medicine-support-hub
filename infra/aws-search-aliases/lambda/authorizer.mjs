// HTTP API Lambda authorizer (simple responses) for the reviewer-only alias routes. NOT in the VPC (needs Appwrite).
// Verifies the Appwrite JWT by calling GET /account with it (Appwrite checks the signature and expiry), then
// authorises ONLY server-controlled facts: Appwrite Auth labels (users cannot set their own labels) or a verified
// email on the REVIEWER_EMAILS allowlist. Client-editable profile fields are never trusted.
export const REVIEWER_LABELS = new Set(['pharmacist', 'platform_admin', 'admin', 'super_admin']);

export function isReviewer(user, allowEmails = []) {
  if (!user || !user.$id || user.status === false) return false;
  if ((user.labels || []).some(l => REVIEWER_LABELS.has(String(l).toLowerCase().trim()))) return true;
  const email = String(user.email || '').toLowerCase().trim();
  return Boolean(email && user.emailVerification === true && allowEmails.includes(email));
}

export function makeAuthorizer({ fetchImpl = fetch, endpoint = process.env.APPWRITE_ENDPOINT, project = process.env.APPWRITE_PROJECT,
  emails = String(process.env.REVIEWER_EMAILS || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean) } = {}) {
  return async (ev) => {
    const jwt = String(ev.headers?.authorization || '').replace(/^Bearer\s+/i, '').trim();
    if (!jwt || jwt.length > 4096) return { isAuthorized: false };
    try {
      const res = await fetchImpl(`${endpoint}/account`, { headers: { 'x-appwrite-project': project, 'x-appwrite-jwt': jwt } });
      if (!res.ok) return { isAuthorized: false };
      const user = await res.json();
      return isReviewer(user, emails) ? { isAuthorized: true, context: { reviewerId: String(user.$id) } } : { isAuthorized: false };
    } catch (e) { console.error('authorizer', e.message); return { isAuthorized: false }; }
  };
}
export const handler = makeAuthorizer();
