// Public runtime config: GET /config -> { authBackend }. Source of truth is one SSM parameter, so the switch can be
// flipped in the AWS console without a build or deploy. No secrets, no per-user data. Cached 15 s per instance.
// Fail safe: a read error or an invalid value keeps the last good value, then the fallback (default "both").
import { parseAuthModes } from './auth.mjs';

const label = modes => modes.length === 2 ? 'both' : modes[0];

export const makeConfigHandler = ({ readValue, fallback = 'both', ttlMs = 15000, now = () => Date.now() }) => {
  let value = label(parseAuthModes(fallback) ?? ['appwrite', 'cognito']);
  let at = -Infinity;
  return async () => {
    if (now() - at >= ttlMs) {
      at = now();
      try {
        const modes = parseAuthModes(await readValue());
        if (modes) value = label(modes);
      } catch { /* keep last good value */ }
    }
    return {
      statusCode: 200,
      headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=15' },
      body: JSON.stringify({ authBackend: value }),
    };
  };
};
