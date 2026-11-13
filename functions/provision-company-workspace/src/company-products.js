/**
 * Company product listing rules.
 *
 * Production writes go through product-actions.js on Appwrite. New rows are
 * forced to pending. Duplicates are refused. product_limit counts pending,
 * needs_review, and approved rows. Rejected and withdrawn rows do not count.
 * A role, status, or limit in the request body is ignored. Approval does not
 * look up a Supabase user; approving the same product again is a no-op.
 */

import { createHash } from "node:crypto";
import { callerMayProvision } from "./provision.js";

export const STARTER_PRODUCT_LIMIT = 50;
export const MAX_IMPORT_ROWS = 200;

const LISTING_ROLES = new Set([
  "company_admin",
  "member",
  "company_member",
  "company_ceo",
  "product_manager",
  "line_manager",
  "company_rep",
]);

const OPEN_STATUSES = new Set(["pending", "needs_review", "approved"]);
const REVIEW_ACTIONS = new Set(["review_queue", "review_product"]);
const MEMBER_ACTIONS = new Set(["products", "submit_products"]);

const EDA_PATTERN = /^[A-Za-z0-9][A-Za-z0-9./-]{0,63}$/;
const HTTPS_URL = /^https:\/\/\S+$/;

export class ProductError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function mayListProducts(role) {
  return LISTING_ROLES.has(String(role || "").trim().toLowerCase());
}

export function normalizeProductToken(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function productIdentityKey(draft) {
  return [
    normalizeProductToken(draft.brand_name_en),
    normalizeProductToken(draft.scientific_name),
    normalizeProductToken(draft.strength),
    normalizeProductToken(draft.dosage_form),
    normalizeProductToken(draft.pack_size),
  ].join("|");
}

/** Unique index value: company + brand + ingredient + strength + dosage form + pack size. */
export function openIdentitySlot(companySlug, identityKey) {
  const raw = `${companySlug}|${identityKey}`;
  if (raw.length <= 512) return raw;
  return `${companySlug}|${createHash("sha256").update(String(identityKey)).digest("hex")}`;
}

export function closedIdentitySlot(slot, status, id) {
  const raw = `${slot}|${status}|${id}`;
  if (raw.length <= 700) return raw;
  return createHash("sha256").update(raw).digest("hex");
}

export function listingCanonicalId(key) {
  const hex = createHash("md5").update(String(key || "")).digest("hex").slice(0, 13);
  const value = Number.parseInt(hex, 16);
  return value > 0 ? value : 1;
}

function clean(value, max) {
  const text = String(value || "").trim();
  if (!text) return "";
  if (text.length > max) {
    throw new ProductError(400, "A product field is too long.");
  }
  return text;
}

export function normalizeIncomingProduct(raw) {
  if (!raw || typeof raw !== "object") {
    throw new ProductError(400, "Each product must be an object.");
  }
  const draft = {
    brand_name_en: clean(raw.brand_name_en, 200),
    brand_name_ar: clean(raw.brand_name_ar, 200),
    scientific_name: clean(raw.scientific_name, 300),
    strength: clean(raw.strength, 80),
    dosage_form: clean(raw.dosage_form, 80),
    pack_size: clean(raw.pack_size, 80),
    eda_registration_number: clean(raw.eda_registration_number, 64),
    image_url: clean(raw.image_url, 500),
  };
  if (draft.brand_name_en.length < 2) {
    throw new ProductError(400, "Brand name (English) is required.");
  }
  if (draft.scientific_name.length < 2) {
    throw new ProductError(400, "Scientific or active ingredient is required.");
  }
  if (!draft.strength) throw new ProductError(400, "Strength is required.");
  if (!draft.dosage_form) throw new ProductError(400, "Dosage form is required.");
  if (!draft.pack_size) throw new ProductError(400, "Pack size is required.");
  if (draft.eda_registration_number && !EDA_PATTERN.test(draft.eda_registration_number)) {
    throw new ProductError(400, "EDA registration number is not valid.");
  }
  if (draft.image_url && !HTTPS_URL.test(draft.image_url)) {
    throw new ProductError(400, "Image URL must be an https link.");
  }
  return {
    ...draft,
    brand_name_ar: draft.brand_name_ar || null,
    eda_registration_number: draft.eda_registration_number || null,
    image_url: draft.image_url || null,
    identity_key: productIdentityKey(draft),
    status: "pending",
    canonical_id: null,
  };
}

function memberFor(store, profile, actorExternal, actorEmail) {
  const external = String(actorExternal || "").trim();
  const email = String(actorEmail || "").trim().toLowerCase();
  return store.members.find(
    (member) =>
      member.organization_id === profile.organization_id &&
      member.is_active &&
      (member.external_user_id === external || (email && member.external_user_id === email)),
  );
}

function openProducts(store, profileId) {
  return store.products.filter(
    (product) => product.profile_id === profileId && OPEN_STATUSES.has(product.status),
  );
}

export function productSummary(store, profile) {
  const limit = Number(profile.product_limit) > 0 ? Number(profile.product_limit) : STARTER_PRODUCT_LIMIT;
  const products = store.products.filter(
    (product) => product.profile_id === profile.id && product.status !== "withdrawn",
  );
  return {
    profile_id: profile.id,
    company_slug: profile.company_slug,
    display_name: profile.display_name,
    used: openProducts(store, profile.id).length,
    product_limit: limit,
    products,
  };
}

export function createProductStore() {
  return { profiles: [], members: [], products: [], seq: 1 };
}

export function submitCompanyProducts(store, input) {
  const profile = store.profiles.find((row) => row.id === input.profileId);
  if (!profile) throw new ProductError(404, "Company profile not found.");
  if (profile.verification_status !== "verified") {
    throw new ProductError(403, "Only a verified company can list products.");
  }
  const member = memberFor(store, profile, input.actorExternal, input.actorEmail);
  if (!member || !mayListProducts(member.role)) {
    throw new ProductError(403, "Only company admins and members can add products.");
  }
  const incoming = Array.isArray(input.products) ? input.products : null;
  if (!incoming || incoming.length < 1) throw new ProductError(400, "Add at least one product.");
  if (incoming.length > MAX_IMPORT_ROWS) {
    throw new ProductError(400, "Import at most 200 products at a time.");
  }
  const limit = Number(profile.product_limit) > 0 ? Number(profile.product_limit) : STARTER_PRODUCT_LIMIT;
  const used = openProducts(store, profile.id).length;
  if (used + incoming.length > limit) {
    throw new ProductError(409, `Product limit reached (${used} of ${limit} products).`);
  }
  const seen = new Set(openProducts(store, profile.id).map((product) => product.identity_key));
  const prepared = incoming.map((raw) => {
    const row = normalizeIncomingProduct(raw);
    if (seen.has(row.identity_key)) {
      throw new ProductError(
        409,
        `A product with this name, ingredient, strength, dosage form, and pack size already exists and was not overwritten. (${row.brand_name_en})`,
      );
    }
    seen.add(row.identity_key);
    return row;
  });
  const before = store.products.length;
  for (const row of prepared) {
    store.products.push({
      ...row,
      id: `prod_${store.seq}`,
      profile_id: profile.id,
      organization_id: profile.organization_id,
      company_slug: profile.company_slug,
      submitted_by_external: String(input.actorExternal || ""),
    });
    store.seq += 1;
  }
  if (store.products.length !== before + prepared.length) {
    throw new ProductError(500, "Import did not finish.");
  }
  return { inserted: prepared.length, summary: productSummary(store, profile) };
}

export function listCompanyProducts(store, input) {
  const profile = store.profiles.find((row) => row.id === input.profileId);
  if (!profile) throw new ProductError(404, "Company profile not found.");
  const member = memberFor(store, profile, input.actorExternal, input.actorEmail);
  if (!member) {
    throw new ProductError(403, "Only company members can view company products.");
  }
  return productSummary(store, profile);
}

function publishedBody(product) {
  return {
    id: product.id,
    status: "approved",
    canonical_id: product.canonical_id,
    product_url: `/catalog/${product.canonical_id}`,
    drug_url: `/drug/${product.canonical_id}`,
  };
}

export function reviewCompanyProduct(store, input) {
  const decision = input.decision === "approved" || input.decision === "rejected" ? input.decision : "";
  if (!decision) throw new ProductError(400, "Decision must be approved or rejected.");
  const product = store.products.find((row) => row.id === input.productId);
  if (!product) throw new ProductError(404, "Product not found.");
  if (product.status === "approved" && decision === "approved") {
    if (!product.canonical_id) {
      product.canonical_id = listingCanonicalId(`listing|${product.identity_key}|${product.company_slug}`);
    }
    product.published = true;
    return publishedBody(product);
  }
  if (product.status === "rejected" && decision === "rejected") {
    return { id: product.id, status: "rejected", canonical_id: null };
  }
  if (!["pending", "needs_review"].includes(product.status)) {
    throw new ProductError(400, "This product has already been reviewed.");
  }
  if (decision === "rejected") {
    product.status = "rejected";
    product.canonical_id = null;
    return { id: product.id, status: "rejected", canonical_id: null };
  }
  product.status = "approved";
  product.canonical_id = listingCanonicalId(`listing|${product.identity_key}|${product.company_slug}|${product.id}`);
  product.published = true;
  return publishedBody(product);
}

export function approvedProductPage(store, canonicalIdValue) {
  const id = Number(canonicalIdValue);
  return (
    store.products.find((product) => product.status === "approved" && product.canonical_id === id) || null
  );
}

function result(status, body) {
  return { status, body };
}

function actorOf(account) {
  return {
    actorExternal: String(account?.$id || ""),
    actorEmail: String(account?.email || "").toLowerCase(),
  };
}

export async function handleCompanyProductAction(body, account, deps) {
  const action = String(body?.action || "");
  if (!MEMBER_ACTIONS.has(action) && !REVIEW_ACTIONS.has(action)) return null;
  if (!account?.$id) return result(401, { error: "Authentication required" });

  try {
    if (action === "products" || action === "submit_products") {
      const profileId = String(body.profileId || body.profile_id || "").trim();
      if (!profileId) return result(400, { error: "Company profile is required." });
      const actor = actorOf(account);
      if (action === "products") {
        if (typeof deps.listProducts !== "function") {
          return result(503, { error: "Company product listing is not configured yet." });
        }
        const summary = await deps.listProducts({ profileId, ...actor });
        return result(200, { ok: true, summary });
      }
      if (!Array.isArray(body.products)) return result(400, { error: "Add at least one product." });
      if (typeof deps.submitProducts !== "function") {
        return result(503, { error: "Company product listing is not configured yet." });
      }
      const saved = await deps.submitProducts({
        profileId,
        ...actor,
        products: body.products,
      });
      return result(200, { ok: true, inserted: saved.inserted, summary: saved.summary });
    }

    if (!callerMayProvision(account, deps.env || {})) {
      return result(403, { error: "Industry review permission required." });
    }
    if (action === "review_queue") {
      if (typeof deps.listReviewQueue !== "function") {
        return result(503, { error: "Company product review is not configured yet." });
      }
      const products = await deps.listReviewQueue();
      return result(200, { ok: true, products: Array.isArray(products) ? products : [] });
    }
    const productId = String(body.productId || body.product_id || "").trim();
    const decision = body.decision === "approved" || body.decision === "rejected" ? body.decision : "";
    if (!productId || !decision) {
      return result(400, { error: "Product id and decision are required." });
    }
    if (typeof deps.reviewProduct !== "function") {
      return result(503, { error: "Company product review is not configured yet." });
    }
    const reviewed = await deps.reviewProduct({
      productId,
      decision,
      reviewerNotes: String(body.reviewerNotes || body.reviewer_notes || ""),
      reviewerId: String(account.$id || ""),
      reviewerEmail: String(account.email || "").toLowerCase(),
    });
    return result(200, { ok: true, product: reviewed });
  } catch (err) {
    const status = Number(err?.status) || 500;
    return result(status, {
      error: err instanceof Error ? err.message : "Product request failed.",
    });
  }
}
