// Kill switch for every phase 2 writer Lambda. Appwrite stays the sole writer until cut-over, so the
// default is OFF: unless WRITES_ENABLED is exactly "true", the handler is never called and nothing is written.
export const writesEnabled = () => process.env.WRITES_ENABLED === "true";
export function gate(handler, name) {
  return async (event, ctx) => {
    if (!writesEnabled()) {
      console.log(JSON.stringify({ fn: name, skipped: "WRITES_ENABLED is not true" }));
      return { statusCode: 503, headers: { "content-type": "application/json" }, body: JSON.stringify({ error: "writes disabled", fn: name }) };
    }
    return handler(event, ctx);
  };
}
