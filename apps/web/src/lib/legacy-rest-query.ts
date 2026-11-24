/** Pure helpers for leftover PostgREST query strings used by Appwrite read adapters. */

export function restPathname(path: string): string {
  return path.split("?")[0] || path;
}

export function isMedicineProductTablePath(path: string): boolean {
  const base = restPathname(path);
  return (
    base === "/rest/v1/medicines" ||
    base === "/rest/v1/medicine_encyclopedia_products_v2"
  );
}

export function isMedicineSearchRpcPath(path: string): boolean {
  const base = restPathname(path);
  return (
    base === "/rest/v1/rpc/search_medicine_encyclopedia_v4" ||
    base === "/rest/v1/rpc/search_medicines_catalog"
  );
}

export function clampLimit(value: unknown, fallback = 20, max = 100): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(1, Math.floor(n)));
}

export function clampOffset(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.floor(n));
}

export type FacetRow = {
  facet_type?: string;
  facet_value?: string;
  product_count?: number;
  records?: number;
};

function ilikeToRegExp(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/%/g, "*")
    .replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`, "i");
}

export function applyFacetQuery<T extends FacetRow>(rows: T[], path: string): T[] {
  const params = new URLSearchParams(path.split("?")[1] || "");
  let out = rows.slice();

  const typeRaw = params.get("facet_type") || "";
  if (typeRaw.startsWith("eq.")) {
    const value = typeRaw.slice(3);
    out = out.filter((row) => row.facet_type === value);
  } else if (typeRaw.startsWith("in.(") && typeRaw.endsWith(")")) {
    const allowed = new Set(
      typeRaw
        .slice(4, -1)
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean),
    );
    out = out.filter((row) => allowed.has(String(row.facet_type || "")));
  }

  const valueRaw = params.get("facet_value") || "";
  if (valueRaw.toLowerCase().startsWith("ilike.")) {
    const re = ilikeToRegExp(valueRaw.slice(6));
    out = out.filter((row) => re.test(String(row.facet_value || "")));
  }

  const order = params.get("order") || "";
  if (order === "product_count.desc") {
    out.sort((a, b) => Number(b.product_count || 0) - Number(a.product_count || 0));
  }

  const limitRaw = params.get("limit");
  const limit =
    limitRaw && /^\d+$/.test(limitRaw)
      ? Math.min(200, Math.max(1, Number(limitRaw)))
      : 200;
  return out.slice(0, limit);
}

export function asProfileList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item || "").trim()).filter(Boolean);
  }
  if (typeof value === "string" && value.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item || "").trim()).filter(Boolean);
      }
    } catch {
      /* comma-separated fallback */
    }
  }
  if (typeof value === "string") {
    return value.split(",").map((item) => item.trim()).filter(Boolean);
  }
  return [];
}

/** Returns organization ids, or null when this is not an organization_id filter. */
export function parseOrganizationIds(orgRaw: string): string[] | null {
  const raw = orgRaw.trim();
  if (raw.startsWith("eq.")) {
    const id = raw.slice(3).trim();
    return id ? [id] : [];
  }
  if (raw.startsWith("in.(") && raw.endsWith(")")) {
    return raw
      .slice(4, -1)
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean)
      .slice(0, 25);
  }
  return null;
}
