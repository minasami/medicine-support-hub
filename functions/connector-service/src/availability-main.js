/**
 * Public entrypoint for connector-availability.
 * Always lists retail availability as a logged-out caller. Never reads a JWT,
 * never checks team membership, and never exposes wholesale fields or writes.
 */
import { handleAction } from "./actions.js";
import { ConnectorError, corsHeadersFor } from "./access.js";
import {
  apiKeyFrom,
  createAppwriteStore,
  createRequester,
  endpointOf,
  projectOf,
} from "./store.js";

function parseBody(req) {
  if (req.bodyJson && typeof req.bodyJson === "object") return req.bodyJson;
  if (req.body && typeof req.body === "object") return req.body;
  try {
    return JSON.parse(req.body || "{}");
  } catch {
    return null;
  }
}

export async function runPublicAvailability({ req, res, log, error, store }) {
  const CORS = corsHeadersFor(req);
  if (req.method === "OPTIONS") return res.json({ ok: true }, 204, CORS);
  const body = parseBody(req) || {};
  try {
    if (String(body.action || "").trim() !== "list_availability") {
      throw new ConnectorError(403, "This function only lists availability.");
    }
    const db =
      store ||
      createAppwriteStore(
        createRequester({
          endpoint: endpointOf(process.env),
          project: projectOf(process.env),
          key: apiKeyFrom(req.headers, process.env),
        }),
      );
    const result = await handleAction(db, "list_availability", body, null, process.env);
    return res.json(result, 200, CORS);
  } catch (err) {
    const status = Number(err?.status || 500);
    const message = err instanceof ConnectorError || status < 500 ? err.message : "Connector request failed.";
    if (status >= 500) error?.(err?.message || message);
    else log?.(message);
    return res.json({ ok: false, error: message }, status, CORS);
  }
}

export default async (ctx) => runPublicAvailability(ctx);
