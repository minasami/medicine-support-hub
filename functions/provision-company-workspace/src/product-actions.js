/**
 * Company product writes on Appwrite.
 * The 50 cap is a per-company count of pending, needs_review, and approved rows.
 * Rejected and withdrawn rows are outside that count and outside the open
 * identity slot, so they do not block a new submission. New rows are pending.
 */

import { qEqual, qLimit, qOrderAsc, qOrderDesc, publicReadPermissions, teamReadPermissions } from "./appwrite-db.js";
import { COLLECTIONS, OPEN_PRODUCT_STATUSES } from "./collections.js";
import {
  MAX_IMPORT_ROWS,
  ProductError,
  STARTER_PRODUCT_LIMIT,
  closedIdentitySlot,
  listingCanonicalId,
  mayListProducts,
  normalizeIncomingProduct,
  openIdentitySlot,
} from "./company-products.js";
import { workspaceDocumentId } from "./ids.js";

const PAGE = 200;

function docId(doc) {
  return doc?.$id || doc?.id || "";
}

async function countOpen(db, profileId) {
  const listed = await db.listDocuments(COLLECTIONS.products, [
    qEqual("profile_id", profileId),
    qEqual("status", OPEN_PRODUCT_STATUSES),
    qLimit(1),
  ]);
  return Number(listed.total ?? 0);
}

async function loadProfile(db, profileId) {
  const profile = await db.getDocument(COLLECTIONS.profiles, profileId);
  if (!profile) throw new ProductError(404, "Company profile not found.");
  return profile;
}

async function actorMember(db, profile, actorExternal, actorEmail) {
  const organizationId = profile.organization_id || profile.team_id;
  const external = String(actorExternal || "").trim();
  const email = String(actorEmail || "").trim().toLowerCase();
  if (external) {
    const byUser = await db.listDocuments(COLLECTIONS.members, [
      qEqual("organization_id", organizationId),
      qEqual("external_user_id", external),
      qLimit(1),
    ]);
    if (byUser.documents?.[0]?.is_active !== false && byUser.documents[0]) return byUser.documents[0];
  }
  if (!email) return null;
  const byEmail = await db.listDocuments(COLLECTIONS.members, [
    qEqual("organization_id", organizationId),
    qEqual("email", email),
    qLimit(1),
  ]);
  const member = byEmail.documents?.[0];
  return member && member.is_active !== false ? member : null;
}

function limitOf(profile) {
  return Number(profile.product_limit) > 0 ? Number(profile.product_limit) : STARTER_PRODUCT_LIMIT;
}

function toProduct(doc) {
  return {
    id: docId(doc),
    brand_name_en: doc.brand_name_en || "",
    brand_name_ar: doc.brand_name_ar || null,
    scientific_name: doc.scientific_name || "",
    strength: doc.strength || "",
    dosage_form: doc.dosage_form || "",
    pack_size: doc.pack_size || "",
    eda_registration_number: doc.eda_registration_number || null,
    image_url: doc.image_url || null,
    identity_key: doc.identity_key || "",
    status: doc.status || "pending",
    canonical_id: doc.canonical_id == null ? null : Number(doc.canonical_id),
    created_at: doc.$createdAt || doc.created_at || "",
  };
}

async function summaryFor(db, profile) {
  const listed = await db.listDocuments(COLLECTIONS.products, [
    qEqual("profile_id", docId(profile)),
    qOrderDesc("$createdAt"),
    qLimit(PAGE),
  ]);
  const products = (listed.documents || [])
    .filter((row) => row.status !== "withdrawn")
    .map(toProduct);
  return {
    profile_id: docId(profile),
    company_slug: profile.company_slug,
    display_name: profile.display_name,
    used: await countOpen(db, docId(profile)),
    product_limit: limitOf(profile),
    products,
  };
}

export async function listProductsOnAppwrite(db, input) {
  const profile = await loadProfile(db, input.profileId);
  const member = await actorMember(db, profile, input.actorExternal, input.actorEmail);
  if (!member) throw new ProductError(403, "Only company members can view company products.");
  return summaryFor(db, profile);
}

async function openSlotTaken(db, slot) {
  const listed = await db.listDocuments(COLLECTIONS.products, [qEqual("identity_slot", slot), qLimit(1)]);
  const found = listed.documents?.[0];
  return found && OPEN_PRODUCT_STATUSES.includes(found.status) ? found : null;
}

export async function submitProductsOnAppwrite(db, input) {
  const profile = await loadProfile(db, input.profileId);
  if (profile.verification_status !== "verified") {
    throw new ProductError(403, "Only a verified company can list products.");
  }
  const member = await actorMember(db, profile, input.actorExternal, input.actorEmail);
  if (!member || !mayListProducts(member.role)) {
    throw new ProductError(403, "Only company admins and members can add products.");
  }
  const incoming = Array.isArray(input.products) ? input.products : null;
  if (!incoming || incoming.length < 1) throw new ProductError(400, "Add at least one product.");
  if (incoming.length > MAX_IMPORT_ROWS) throw new ProductError(400, "Import at most 200 products at a time.");

  const limit = limitOf(profile);
  const used = await countOpen(db, docId(profile));
  if (used + incoming.length > limit) {
    throw new ProductError(409, `Product limit reached (${used} of ${limit} products).`);
  }

  const prepared = [];
  const seen = new Set();
  for (const raw of incoming) {
    const row = normalizeIncomingProduct(raw);
    const slot = openIdentitySlot(profile.company_slug, row.identity_key);
    if (seen.has(slot) || await openSlotTaken(db, slot)) {
      throw new ProductError(
        409,
        `A product with this name, ingredient, strength, dosage form, and pack size already exists and was not overwritten. (${row.brand_name_en})`,
      );
    }
    seen.add(slot);
    prepared.push({ ...row, identity_slot: slot });
  }

  const permissions = teamReadPermissions(profile.team_id || profile.organization_id);
  for (const row of prepared) {
    const id = workspaceDocumentId("product", `${profile.company_slug}:${row.identity_slot}:${Date.now()}:${Math.random()}`);
    try {
      await db.createDocument(COLLECTIONS.products, id, {
        profile_id: docId(profile),
        organization_id: profile.organization_id,
        company_slug: profile.company_slug,
        company_name: profile.display_name || profile.company_slug,
        brand_name_en: row.brand_name_en,
        brand_name_ar: row.brand_name_ar || "",
        scientific_name: row.scientific_name,
        strength: row.strength,
        dosage_form: row.dosage_form,
        pack_size: row.pack_size,
        eda_registration_number: row.eda_registration_number || "",
        image_url: row.image_url || "",
        identity_key: row.identity_key,
        identity_slot: row.identity_slot,
        status: "pending",
        submitted_by_external: String(input.actorExternal || ""),
      }, permissions);
    } catch (error) {
      if (error?.status === 409) {
        throw new ProductError(
          409,
          `A product with this name, ingredient, strength, dosage form, and pack size already exists and was not overwritten. (${row.brand_name_en})`,
        );
      }
      throw error;
    }
  }
  return { inserted: prepared.length, summary: await summaryFor(db, profile) };
}

function approvedBody(product, canonicalId) {
  return {
    id: docId(product),
    status: "approved",
    canonical_id: canonicalId,
    product_url: `/catalog/${canonicalId}`,
    drug_url: `/drug/${canonicalId}`,
  };
}

async function canonicalTaken(db, canonicalId, productId) {
  const checks = [
    [COLLECTIONS.verified, (doc) => doc.contribution_id === productId],
    [COLLECTIONS.products, (doc) => docId(doc) === productId],
    [COLLECTIONS.medicines, (doc) => doc.source_kind === "company_workspace" && doc.code === productId],
  ];
  for (const [collection, ours] of checks) {
    let listed = { documents: [] };
    try {
      listed = await db.listDocuments(collection, [qEqual("canonical_id", canonicalId), qLimit(1)]);
    } catch (error) {
      if (error?.status === 404) continue;
      throw error;
    }
    const doc = listed.documents?.[0];
    if (doc && !ours(doc)) return true;
  }
  return false;
}

async function allocateCanonical(db, product) {
  if (Number(product.canonical_id) > 0 && product.status === "approved") {
    return { id: Number(product.canonical_id), key: product.canonical_key || "" };
  }
  let key = `listing|${product.identity_key}|${product.company_slug}`;
  let id = listingCanonicalId(key);
  if (await canonicalTaken(db, id, docId(product))) {
    key = `${key}|${docId(product)}`;
    id = listingCanonicalId(key);
  }
  if (await canonicalTaken(db, id, docId(product))) {
    throw new ProductError(409, "Canonical product identifier collision; manual review is required.");
  }
  return { id, key };
}

async function createIfMissing(db, collection, id, data, permissions) {
  const existing = await db.getDocument(collection, id);
  if (existing) return existing;
  try {
    return await db.createDocument(collection, id, data, permissions);
  } catch (error) {
    if (error?.status === 409) return db.getDocument(collection, id);
    throw error;
  }
}

function medicinePayload(product, profile, canonical) {
  const details = [
    product.strength ? `Strength: ${product.strength}` : "",
    product.pack_size ? `Pack size: ${product.pack_size}` : "",
    product.eda_registration_number ? `EDA registration: ${product.eda_registration_number}` : "",
  ].filter(Boolean);
  const data = {
    canonical_id: canonical.id,
    name_en: product.brand_name_en,
    name_ar: product.brand_name_ar || "",
    scientific_name: product.scientific_name,
    manufacturer: profile.display_name || product.company_slug,
    dosage_form: product.dosage_form,
    strength: product.strength,
    route: product.dosage_form,
    image_url: product.image_url || "",
    description: details.join(". "),
    is_hidden: false,
    lifecycle_status: "published",
    source_kind: "company_workspace",
    has_verified_dataset: true,
    code: docId(product),
  };
  for (const key of Object.keys(data)) {
    if (data[key] === "") delete data[key];
  }
  return data;
}

async function publishProduct(db, profile, product, reviewerId, log) {
  const canonical = await allocateCanonical(db, product);
  const permissions = publicReadPermissions(profile.team_id || profile.organization_id);
  const verifiedId = workspaceDocumentId("verified", docId(product));
  const byContribution = await db.listDocuments(COLLECTIONS.verified, [
    qEqual("contribution_id", docId(product)),
    qLimit(1),
  ]);
  if (!byContribution.documents?.[0]) {
    await createIfMissing(db, COLLECTIONS.verified, verifiedId, {
      contribution_id: docId(product),
      profile_id: docId(profile),
      organization_id: profile.organization_id || "",
      company_slug: product.company_slug,
      canonical_id: canonical.id,
      canonical_key: canonical.key,
      commercial_name_en: product.brand_name_en,
      commercial_name_ar: product.brand_name_ar || "",
      scientific_name: product.scientific_name,
      manufacturer: profile.display_name || product.company_slug,
      route: product.dosage_form,
      image_url: product.image_url || "",
      product_url: `/catalog/${canonical.id}`,
      product_code: product.pack_size,
      registration_reference: product.eda_registration_number || "",
      strength: product.strength,
      dosage_form: product.dosage_form,
      pack_size: product.pack_size,
      source_name: profile.display_name || product.company_slug,
      status: "active",
      approved_by: reviewerId || "",
      approved_at: new Date().toISOString(),
    }, permissions);
  }
  const relationshipId = workspaceDocumentId("relationship", `${canonical.id}|${product.company_slug}|manufacturer`);
  await createIfMissing(db, COLLECTIONS.relationships, relationshipId, {
    canonical_id: canonical.id,
    company_name: String(profile.display_name || product.company_slug).slice(0, 180),
    company_slug: product.company_slug,
    relationship_role: "manufacturer",
    relationship_position: 1,
    source_manufacturer_label: String(profile.display_name || product.company_slug).slice(0, 180),
    relationship_basis: "manufacturer_field",
    product_name: product.brand_name_en,
    name_ar: product.brand_name_ar || "",
    manufacturer: profile.display_name || product.company_slug,
  }, permissions);
  try {
    const medicineId = `cwp${canonical.id}`.slice(0, 36);
    await createIfMissing(db, COLLECTIONS.medicines, medicineId, medicinePayload(product, profile, canonical), [`read("any")`]);
  } catch (error) {
    if (error?.status !== 409) {
      log?.(`public medicines publish skipped: ${error instanceof Error ? error.message : "error"}`);
    }
  }
  return canonical;
}

export async function reviewProductOnAppwrite(db, input, log) {
  const decision = input.decision === "approved" || input.decision === "rejected" ? input.decision : "";
  if (!decision) throw new ProductError(400, "Decision must be approved or rejected.");
  const product = await db.getDocument(COLLECTIONS.products, input.productId);
  if (!product) throw new ProductError(404, "Product not found.");
  const profile = await loadProfile(db, product.profile_id);

  if (product.status === "approved" && decision === "approved") {
    const canonical = await publishProduct(db, profile, product, input.reviewerId || input.reviewerEmail || "", log);
    return approvedBody(product, Number(product.canonical_id) || canonical.id);
  }
  if (product.status === "rejected" && decision === "rejected") {
    return { id: docId(product), status: "rejected", canonical_id: null };
  }
  if (!OPEN_PRODUCT_STATUSES.includes(product.status) || product.status === "approved") {
    throw new ProductError(400, "This product has already been reviewed.");
  }
  if (decision === "rejected") {
    await db.updateDocument(COLLECTIONS.products, docId(product), {
      status: "rejected",
      identity_slot: closedIdentitySlot(product.identity_slot || openIdentitySlot(product.company_slug, product.identity_key), "rejected", docId(product)),
      reviewed_by: input.reviewerId || input.reviewerEmail || "",
      reviewed_at: new Date().toISOString(),
      review_notes: String(input.reviewerNotes || "").slice(0, 2000),
    });
    return { id: docId(product), status: "rejected", canonical_id: null };
  }

  const canonical = await publishProduct(db, profile, product, input.reviewerId || input.reviewerEmail || "", log);
  await db.updateDocument(COLLECTIONS.products, docId(product), {
    status: "approved",
    canonical_id: canonical.id,
    canonical_key: canonical.key,
    reviewed_by: input.reviewerId || input.reviewerEmail || "",
    reviewed_at: new Date().toISOString(),
    review_notes: String(input.reviewerNotes || "").slice(0, 2000),
  });
  return approvedBody(product, canonical.id);
}

export async function listReviewQueueOnAppwrite(db) {
  const listed = await db.listDocuments(COLLECTIONS.products, [
    qEqual("status", ["pending", "needs_review"]),
    qOrderAsc("$createdAt"),
    qLimit(PAGE),
  ]);
  return (listed.documents || []).map((doc) => ({
    ...toProduct(doc),
    profile_id: doc.profile_id,
    company_slug: doc.company_slug,
    company_name: doc.company_name || doc.company_slug,
  }));
}
