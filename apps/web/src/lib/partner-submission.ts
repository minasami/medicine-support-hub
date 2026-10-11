/** Partner writes must never fall through to local compatibility data. */
const partnerCollections = new Set([
  "medicine_distribution_availability",
  "company_area_representatives",
  "company_representative_messages",
]);

export function assertPartnerWriteSupported(path: string, method: string, appwriteConfigured: boolean): void {
  const collection = path.split("?")[0].replace(/^\/?rest\/v1\//, "");
  if (appwriteConfigured && partnerCollections.has(collection) &&
      ["POST", "PATCH", "PUT", "DELETE"].includes(method.toUpperCase())) {
    throw new Error("This company service is not connected yet. Your submission has not been saved.");
  }
}

export type PartnerFetch = <T = unknown>(path: string, init?: RequestInit) => Promise<T>;

export async function submitPartnerRecord(
  fetchRecord: PartnerFetch,
  collection: string,
  payload: Record<string, unknown>,
): Promise<string> {
  if (!partnerCollections.has(collection)) throw new Error("Unknown company submission service.");
  const result = await fetchRecord<unknown>(`/rest/v1/${collection}`, {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify(payload),
  });
  const row = Array.isArray(result) && result.length === 1 ? result[0] : null;
  if (!row || typeof row.id !== "string" || !row.id.trim()) {
    throw new Error("We could not confirm that your submission was saved. Your entries have been kept. Check its status before submitting again.");
  }
  return row.id;
}
