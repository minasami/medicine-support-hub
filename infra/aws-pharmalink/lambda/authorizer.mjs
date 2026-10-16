// Same remote Appwrite /account validation boundary as PR #287; no client claims grant roles.
export const makeAuthorizer = ({ fetchImpl = fetch, endpoint = process.env.APPWRITE_ENDPOINT, project = process.env.APPWRITE_PROJECT } = {}) => async event => {
  const deny = { isAuthorized: false };
  const authorization = event.headers?.authorization ?? event.headers?.Authorization ?? '';
  const match = /^Bearer ([^\s]+)$/i.exec(authorization);
  if (!match || match[1].length > 4096 || !endpoint?.startsWith('https://') || !project) return deny;
  try {
    const response = await fetchImpl(`${endpoint.replace(/\/$/, '')}/account`, {
      headers: { 'X-Appwrite-Project': project, 'X-Appwrite-JWT': match[1] },
      signal: AbortSignal.timeout(5000), redirect: 'error',
    });
    if (!response.ok) return deny;
    const user = await response.json();
    if (user.status !== true || typeof user.$id !== 'string' || !user.$id || user.$id.length > 256) return deny;
    return { isAuthorized: true, context: { authProvider: 'appwrite', authSubject: user.$id } };
  } catch { return deny; }
};
export const handler = makeAuthorizer();
