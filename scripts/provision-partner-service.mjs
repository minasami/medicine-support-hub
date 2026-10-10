#!/usr/bin/env node
// Dry-run by default. Creates only missing collections; rejects unsafe existing permissions.
export const partnerSchema = [
  { id: "partner_companies", fields: [["team_id",36,true],["company_slug",128,true],["display_name",256,true],["status",32,true]], indexes: [["team_status",["team_id","status"]]] },
  ...["medicine_distribution_availability", "company_area_representatives"].map(id => ({
    id,
    fields: [["company_profile_id",36,true],["organization_id",36,true],["submitted_by",36,true],["status",32,true],["is_public","boolean",true],["country",128,false],["governorate",128,false],["city",128,false],["area",128,false],["reviewed_by",36,false],["reviewed_at",64,false],["mutation_token",36,false],
      ...(id === "medicine_distribution_availability"
        ? [["medicine_name",256,true],["channel_type",64,true],["channel_name",256,true],["availability_status",32,true],["source_url",512,false],["observed_at",64,true],["representative_name",256,false],["representative_email",256,false],["representative_phone",64,false]]
        : [["full_name",256,true],["role_title",128,false],["email",256,false],["phone",64,true],["whatsapp_phone",64,false]])],
    indexes: [["company_status",["company_profile_id","status"]],["public_records",["company_profile_id","status","is_public"]],["review_status",["status"]]],
  })),
  { id: "company_representative_messages", fields: [["representative_id",36,true],["company_profile_id",36,true],["organization_id",36,true],["sender_user_id",36,true],["subject",256,true],["body",4000,true],["status",32,true],["status_updated_by",36,false],["status_updated_at",64,false],["mutation_token",36,false]], indexes: [["company_inbox",["company_profile_id"]]] },
  { id: "partner_enquiry_replies", fields: [["message_id",36,true],["company_profile_id",36,true],["sender_user_id",36,true],["sender_role",32,true],["body",4000,true]], indexes: [["thread_messages",["message_id"]]] },
];

export async function provision(call, schema = partnerSchema) {
  for (const collection of schema) {
    const base = `/databases/medicine_support_hub/collections/${collection.id}`;
    let existing;
    try { existing = await call(base); }
    catch (e) {
      if (e.status !== 404) throw e;
      existing = await call("/databases/medicine_support_hub/collections", "POST", { collectionId: collection.id, name: collection.id, permissions: [], documentSecurity: true, enabled: true });
    }
    if (existing.documentSecurity !== true || (existing.$permissions || []).length) {
      throw new Error(`Unsafe collection permissions: ${collection.id}. Inspect manually before continuing.`);
    }
    for (const [key, size, required] of collection.fields) {
      const type = typeof size === "string" ? size : "string";
      const prior = (existing.attributes || []).find(attribute => attribute.key === key);
      if (prior) {
        if (prior.type !== type || prior.required !== required || prior.array === true || (typeof size === "number" && prior.size < size)) throw new Error(`Schema mismatch: ${collection.id}.${key}`);
        continue;
      }
      await call(`${base}/attributes/${type}`, "POST", { key, required, ...(type === "string" ? { size } : type === "integer" ? { min: -1000000000, max: 1000000000 } : {}) });
    }
    // Attribute creation is asynchronous. Fail clearly rather than deploy with missing fields.
    let ready;
    for (let attempt = 0; attempt < 20; attempt++) {
      ready = await call(base);
      if (ready.attributes.some(a => a.status === "failed")) throw new Error(`Attribute creation failed: ${collection.id}`);
      if (collection.fields.every(([key]) => ready.attributes.some(a => a.key === key && a.status === "available"))) break;
      if (attempt === 19) throw new Error(`Attributes not ready: ${collection.id}. Rerun later.`);
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    for (const [key, attributes] of collection.indexes) {
      const prior = (ready.indexes || []).find(index => index.key === key);
      if (prior) {
        if (JSON.stringify(prior.attributes) !== JSON.stringify(attributes) || prior.type !== "key" || prior.status === "failed") throw new Error(`Index mismatch: ${collection.id}.${key}`);
      } else await call(`${base}/indexes`, "POST", { key, type: "key", attributes, orders: attributes.map(() => "ASC") });
    }
    for (let attempt = 0; attempt < 20; attempt++) {
      const indexed = await call(base);
      if (indexed.indexes.some(index => index.status === "failed")) throw new Error(`Index creation failed: ${collection.id}`);
      if (collection.indexes.every(([key]) => indexed.indexes.some(index => index.key === key && index.status === "available"))) break;
      if (attempt === 19) throw new Error(`Indexes not ready: ${collection.id}. Rerun later.`);
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  }
}

if (process.argv[1] && import.meta.url === new URL("file://" + process.argv[1]).href) {
  if (!process.argv.includes("--apply")) {
    console.log(JSON.stringify({ mode: "dry-run", collections: partnerSchema, permissions: [], documentSecurity: true }, null, 2));
  } else {
    const endpoint = String(process.env.APPWRITE_ENDPOINT || "").replace(/\/$/, "");
    const project = process.env.APPWRITE_PROJECT_ID, key = process.env.APPWRITE_API_KEY;
    if (!endpoint || !project || !key) throw new Error("Set explicit APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID, and APPWRITE_API_KEY.");
    await provision(async (path, method = "GET", body) => {
      const response = await fetch(endpoint + path, { method, headers: { "X-Appwrite-Project": project, "X-Appwrite-Key": key, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
      const data = await response.json();
      if (!response.ok) throw Object.assign(new Error(data.message || "Provisioning failed"), { status: response.status });
      return data;
    });
    console.log("Partner collections provisioned. Check index readiness before enabling the service.");
  }
}
