// HTTP API Lambda authorizer for Pharmalink (simple responses). NOT in the VPC (calls Appwrite).
// Verifies the Appwrite JWT via GET /account (Appwrite checks signature + expiry) and passes ONLY the verified
// user id downstream. Roles/company scope are NOT decided here; they are checked in the API Lambda and in RLS.
export function makeAuthorizer({ fetchImpl = fetch, endpoint = process.env.APPWRITE_ENDPOINT, project = process.env.APPWRITE_PROJECT } = {}) {
  return async (ev) => {
    const jwt = String(ev.headers?.authorization || '').replace(/^Bearer\s+/i, '').trim();
    if (!jwt || jwt.length > 4096) return { isAuthorized: false };
    try {
      const res = await fetchImpl(`${endpoint}/account`, { headers: { 'x-appwrite-project': project, 'x-appwrite-jwt': jwt } });
      if (!res.ok) return { isAuthorized: false };
      const user = await res.json();
      if (!user || !user.$id || user.status === false) return { isAuthorized: false };
      return { isAuthorized: true, context: { userId: String(user.$id) } };
    } catch (e) { console.error('pharmalink authorizer', e.message); return { isAuthorized: false }; }
  };
}
export const handler = makeAuthorizer();
