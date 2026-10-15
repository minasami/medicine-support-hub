// Explicit routing keeps the original public URLs and each handler's own
// authorization checks while sharing one Vercel function.
export const handlers = {
  "admin-drugeye-refresh": () => import("../server/api-handlers/admin-drugeye-refresh.js"),
  "admin-enrichment-writeback": () => import("../server/api-handlers/admin-enrichment-writeback.js"),
  "admin-firecrawl": () => import("../server/api-handlers/admin-firecrawl.js"),
  "admin-integrations": () => import("../server/api-handlers/admin-integrations.js"),
  "admin-ocr": () => import("../server/api-handlers/admin-ocr.js"),
  "admin-search-index": () => import("../server/api-handlers/admin-search-index.js"),
  "grok-sellout": () => import("../server/api-handlers/grok-sellout.js"),
  "medicine-image-search": () => import("../server/api-handlers/medicine-image-search.js"),
};

export function createHandler(routes = handlers) {
  return async function handler(request, response) {
    const pathname = new URL(request.url || "/", "http://localhost").pathname;
    const match = /^\/api\/([a-z0-9-]+)\/?$/.exec(pathname);
    const name = match?.[1];
    if (!name || !Object.hasOwn(routes, name)) {
      response.statusCode = 404;
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ error: "Not found" }));
      return;
    }
    const module = await routes[name]();
    // Vercel transpiles the existing .js ESM handlers to CommonJS. Dynamic
    // import then wraps their exported default in a second default property.
    const target = typeof module.default === "function"
      ? module.default
      : module.default?.default;
    if (typeof target !== "function") throw new Error("API handler unavailable");
    return target(request, response);
  };
}

export default createHandler();

