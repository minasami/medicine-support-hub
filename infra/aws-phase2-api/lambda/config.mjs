// Public runtime config: GET /config -> { authBackend, storageBackend?, storageBackendOverrides?, storageApiEndpoint? }.
// Source of truth is one SSM parameter per switch, so either can be flipped in the AWS console without a build or deploy.
// No secrets, no per-user data. Cached 15 s per instance.
// Fail safe: a read error or an invalid value keeps the last good value, then the fallback (auth: "both", storage: unset).
import { parseAuthModes } from './auth.mjs';

const label = modes => modes.length === 2 ? 'both' : modes[0];

/** Storage switch: a JSON parameter, e.g. {"backend":"aws","overrides":"prescription-images=appwrite","endpoint":"https://..."}.
 *  Unset or invalid keys are omitted, so the web app keeps its build-time value for them. */
export const parseStorageConfig = raw => {
  // null = unusable (keep the last good value); {} = deliberately empty (clear the switch).
  const out = {};
  let value = raw;
  if (value == null || value === '') return out;
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return null; }
  }
  if (typeof value !== 'object' || Array.isArray(value)) return null;
  if (Object.keys(value).length === 0) return out;
  const backend = String(value.backend ?? value.storageBackend ?? '').trim().toLowerCase();
  if (backend === 'appwrite' || backend === 'aws') out.storageBackend = backend;
  const overrides = value.overrides ?? value.storageBackendOverrides;
  if (typeof overrides === 'string' && overrides.trim()) out.storageBackendOverrides = overrides.trim();
  const endpoint = String(value.endpoint ?? value.storageApiEndpoint ?? '').trim().replace(/\/+$/, '');
  if (endpoint.startsWith('https://')) out.storageApiEndpoint = endpoint;
  return Object.keys(out).length ? out : null; // named values, none usable: a broken parameter, not a clear
};

export const makeConfigHandler = ({ readValue, readStorage, fallback = 'both', storageFallback = {}, ttlMs = 15000, now = () => Date.now() }) => {
  let value = label(parseAuthModes(fallback) ?? ['appwrite', 'cognito']);
  let at = -Infinity;
  let storage = parseStorageConfig(storageFallback) ?? {};
  let storageAt = -Infinity;
  return async () => {
    if (now() - at >= ttlMs) {
      at = now();
      try {
        const modes = parseAuthModes(await readValue());
        if (modes) value = label(modes);
      } catch { /* keep last good value */ }
    }
    if (readStorage && now() - storageAt >= ttlMs) {
      storageAt = now();
      try {
        const parsed = parseStorageConfig(await readStorage());
        if (parsed) storage = parsed;
      } catch { /* keep last good value */ }
    }
    return {
      statusCode: 200,
      headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=15' },
      body: JSON.stringify({ authBackend: value, ...storage }),
    };
  };
};
