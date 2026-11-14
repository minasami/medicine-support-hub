import assert from "node:assert/strict";
import test from "node:test";
import { COLLECTIONS } from "./collections.js";
import { createMemoryDatabase } from "./memory-appwrite.js";
import {
  listReviewQueueOnAppwrite,
  reviewProductOnAppwrite,
  submitProductsOnAppwrite,
} from "./product-actions.js";

function product(index, extra = {}) {
  return {
    brand_name_en: `Brand ${index}`,
    scientific_name: "Amlodipine",
    strength: `${index} mg`,
    dosage_form: "Tablet",
    pack_size: "30 tablets",
    status: "approved",
    product_limit: 1,
    ...extra,
  };
}

async function seed(limit = 50) {
  const db = createMemoryDatabase();
  await db.createDocument(COLLECTIONS.profiles, "profile-1", {
    company_slug: "eva-pharma",
    display_name: "Eva Pharma",
    verification_status: "verified",
    is_public: true,
    organization_id: "company-eva-pharma",
    team_id: "company-eva-pharma",
    product_limit: limit,
  });
  await db.createDocument(COLLECTIONS.members, "member-1", {
    organization_id: "company-eva-pharma",
    external_user_id: "member-1",
    email: "rep@eva.example",
    role: "company_admin",
    is_active: true,
  });
  return db;
}

const actor = { profileId: "profile-1", actorExternal: "member-1", actorEmail: "rep@eva.example" };

test("the cap is a per-company count and the 51st product is refused", async () => {
  const db = await seed(50);
  const saved = await submitProductsOnAppwrite(db, {
    ...actor,
    products: Array.from({ length: 50 }, (_, index) => product(index + 1)),
  });
  assert.equal(saved.inserted, 50);
  assert.equal(saved.summary.used, 50);
  assert.equal(saved.summary.product_limit, 50);
  await assert.rejects(
    () => submitProductsOnAppwrite(db, { ...actor, products: [product(99)] }),
    /50 of 50 products/,
  );
  assert.equal(db.collections.get(COLLECTIONS.products).size, 50);
});

test("rejected products do not count toward the cap", async () => {
  const db = await seed(1);
  await submitProductsOnAppwrite(db, { ...actor, products: [product(1)] });
  const first = [...db.collections.get(COLLECTIONS.products).values()][0];
  await reviewProductOnAppwrite(db, { productId: first.$id, decision: "rejected", reviewerId: "admin-user" });
  const saved = await submitProductsOnAppwrite(db, { ...actor, products: [product(2)] });
  assert.equal(saved.inserted, 1);
  assert.equal(saved.summary.used, 1);
  await assert.rejects(
    () => submitProductsOnAppwrite(db, { ...actor, products: [product(3)] }),
    /1 of 1 products/,
  );
});

test("a duplicate open identity is refused and the original row is kept", async () => {
  const db = await seed();
  await submitProductsOnAppwrite(db, {
    ...actor,
    products: [product(5, { image_url: "https://cdn.example/old.jpg", status: "approved" })],
  });
  await assert.rejects(
    () => submitProductsOnAppwrite(db, {
      ...actor,
      products: [product(5, { image_url: "https://cdn.example/new.jpg", brand_name_ar: "اسم جديد" })],
    }),
    /was not overwritten/,
  );
  const rows = [...db.collections.get(COLLECTIONS.products).values()];
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "pending");
  assert.equal(rows[0].image_url, "https://cdn.example/old.jpg");
});

test("approval publishes once and a second approval returns the same canonical id", async () => {
  const db = await seed();
  await submitProductsOnAppwrite(db, { ...actor, products: [product(8)] });
  const pending = [...db.collections.get(COLLECTIONS.products).values()][0];
  const first = await reviewProductOnAppwrite(db, { productId: pending.$id, decision: "approved", reviewerId: "admin-user" });
  const second = await reviewProductOnAppwrite(db, { productId: pending.$id, decision: "approved" });
  assert.equal(first.status, "approved");
  assert.equal(typeof first.canonical_id, "number");
  assert.equal(second.canonical_id, first.canonical_id);
  assert.match(first.drug_url, /^\/drug\//);
  assert.equal(db.collections.get(COLLECTIONS.verified).size, 1);
  assert.equal(db.collections.get(COLLECTIONS.relationships).size, 1);
  assert.equal(db.collections.get(COLLECTIONS.medicines).size, 1);
  const published = [...db.collections.get(COLLECTIONS.verified).values()][0];
  assert.equal(published.status, "active");
  assert.equal(published.canonical_id, first.canonical_id);
  const queue = await listReviewQueueOnAppwrite(db);
  assert.equal(queue.length, 0);
});
