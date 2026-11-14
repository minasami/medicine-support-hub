import assert from "node:assert/strict";
import test from "node:test";
import {
  STARTER_PRODUCT_LIMIT,
  approvedProductPage,
  createProductStore,
  handleCompanyProductAction,
  listCompanyProducts,
  openIdentitySlot,
  closedIdentitySlot,
  reviewCompanyProduct,
  submitCompanyProducts,
} from "./company-products.js";

const admin = { $id: "admin-user", labels: ["admin"], email: "admin@example.com", memberships: [] };
const member = { $id: "member-1", labels: [], email: "rep@eva.example", memberships: [] };
const outsider = { $id: "outsider", labels: [], email: "person@example.com", memberships: [] };

function storeWithMember(role = "company_admin") {
  const store = createProductStore();
  store.profiles.push({
    id: "profile-1",
    organization_id: "org-1",
    company_slug: "eva-pharma",
    display_name: "Eva Pharma",
    verification_status: "verified",
    product_limit: STARTER_PRODUCT_LIMIT,
  });
  store.members.push({
    id: "member-1",
    organization_id: "org-1",
    external_user_id: "member-1",
    role,
    is_active: true,
  });
  return store;
}

function product(index, extra = {}) {
  return {
    brand_name_en: `Brand ${index}`,
    brand_name_ar: "",
    scientific_name: "Amlodipine",
    strength: `${index} mg`,
    dosage_form: "Tablet",
    pack_size: "30 tablets",
    eda_registration_number: "",
    image_url: "",
    status: "approved",
    ...extra,
  };
}

function depsFor(store) {
  return {
    listProducts: async (input) => {
      const { listCompanyProducts } = await import("./company-products.js");
      return listCompanyProducts(store, input);
    },
    submitProducts: async (input) => submitCompanyProducts(store, input),
    listReviewQueue: async () => store.products.filter((row) => row.status === "pending"),
    reviewProduct: async (input) => reviewCompanyProduct(store, input),
  };
}

test("a viewer can read the product counter and cannot add products", async () => {
  const store = storeWithMember("viewer");
  const listed = listCompanyProducts(store, {
    profileId: "profile-1",
    actorExternal: "member-1",
    actorEmail: "rep@eva.example",
  });
  assert.equal(listed.used, 0);
  assert.equal(listed.product_limit, 50);

  const viewer = await handleCompanyProductAction(
    { action: "submit_products", profileId: "profile-1", products: [product(1)] },
    member,
    depsFor(store),
  );
  assert.equal(viewer.status, 403);
  assert.equal(store.products.length, 0);
});

test("a non-member cannot add products", async () => {
  const store = storeWithMember("viewer");
  const denied = await handleCompanyProductAction(
    { action: "submit_products", profileId: "profile-1", role: "company_admin", products: [product(1)] },
    outsider,
    depsFor(store),
  );
  assert.equal(denied.status, 403);
  assert.equal(store.products.length, 0);

  const viewer = await handleCompanyProductAction(
    { action: "submit_products", profileId: "profile-1", products: [product(1)] },
    member,
    depsFor(store),
  );
  assert.equal(viewer.status, 403);
  assert.equal(store.products.length, 0);
});

test("new products stay pending and a duplicate does not overwrite", async () => {
  const store = storeWithMember();
  const first = await handleCompanyProductAction(
    {
      action: "submit_products",
      profileId: "profile-1",
      products: [product(5, { image_url: "https://cdn.example/old.jpg", status: "approved" })],
    },
    member,
    depsFor(store),
  );
  assert.equal(first.status, 200);
  assert.equal(store.products.length, 1);
  assert.equal(store.products[0].status, "pending");
  assert.equal(store.products[0].canonical_id, null);
  assert.equal(store.products[0].image_url, "https://cdn.example/old.jpg");
  assert.equal(approvedProductPage(store, 1), null);

  const duplicate = await handleCompanyProductAction(
    {
      action: "submit_products",
      profileId: "profile-1",
      products: [product(5, { image_url: "https://cdn.example/new.jpg", brand_name_ar: "اسم جديد" })],
    },
    member,
    depsFor(store),
  );
  assert.equal(duplicate.status, 409);
  assert.match(duplicate.body.error, /was not overwritten/);
  assert.equal(store.products.length, 1);
  assert.equal(store.products[0].image_url, "https://cdn.example/old.jpg");
  assert.equal(store.products[0].status, "pending");
});

test("the starter cap is 50 and the 51st product is refused", () => {
  const store = storeWithMember();
  const batch = Array.from({ length: 50 }, (_, index) => product(index + 1));
  const saved = submitCompanyProducts(store, {
    profileId: "profile-1",
    actorExternal: "member-1",
    actorEmail: "rep@eva.example",
    products: batch,
  });
  assert.equal(saved.inserted, 50);
  assert.equal(saved.summary.used, 50);
  assert.equal(saved.summary.product_limit, 50);
  assert.equal(store.products.length, 50);
  assert.throws(
    () =>
      submitCompanyProducts(store, {
        profileId: "profile-1",
        actorExternal: "member-1",
        actorEmail: "rep@eva.example",
        products: [product(99)],
      }),
    /50 of 50 products/,
  );
  assert.equal(store.products.length, 50);
});

test("a per-company limit overrides the starter default", () => {
  const store = storeWithMember();
  store.profiles[0].product_limit = 1;
  submitCompanyProducts(store, {
    profileId: "profile-1",
    actorExternal: "member-1",
    products: [product(1)],
  });
  assert.throws(
    () =>
      submitCompanyProducts(store, {
        profileId: "profile-1",
        actorExternal: "member-1",
        products: [product(2)],
      }),
    /1 of 1 products/,
  );
});

test("approval publishes without a supabase auth user and a second approval is idempotent", () => {
  const store = storeWithMember();
  submitCompanyProducts(store, {
    profileId: "profile-1",
    actorExternal: "member-1",
    products: [product(7)],
  });
  const id = store.products[0].id;
  const rejected = reviewCompanyProduct(store, {
    productId: id,
    decision: "rejected",
    reviewerEmail: "",
  });
  assert.equal(rejected.status, "rejected");
  assert.equal(rejected.canonical_id, null);
  assert.equal(approvedProductPage(store, rejected.canonical_id), null);

  submitCompanyProducts(store, {
    profileId: "profile-1",
    actorExternal: "member-1",
    products: [product(8)],
  });
  const second = store.products.find((row) => row.brand_name_en === "Brand 8");
  const approved = reviewCompanyProduct(store, {
    productId: second.id,
    decision: "approved",
    reviewerEmail: "",
  });
  const again = reviewCompanyProduct(store, {
    productId: second.id,
    decision: "approved",
  });
  assert.equal(approved.status, "approved");
  assert.equal(typeof approved.canonical_id, "number");
  assert.equal(again.canonical_id, approved.canonical_id);
  assert.match(approved.drug_url, /^\/drug\//);
  assert.equal(store.products.filter((row) => row.status === "approved").length, 1);
  assert.equal(approvedProductPage(store, approved.canonical_id).brand_name_en, "Brand 8");
  assert.equal(approvedProductPage(store, approved.canonical_id).status, "approved");
});

test("a non-admin cannot open the review queue", async () => {
  const store = storeWithMember();
  const result = await handleCompanyProductAction({ action: "review_queue" }, member, depsFor(store));
  assert.equal(result.status, 403);
  const adminResult = await handleCompanyProductAction({ action: "review_product", productId: "missing", decision: "approved" }, admin, depsFor(store));
  assert.equal(adminResult.status, 404);
});

test("identity slots are a fixed-length sha256 hex so uniqueness covers the full key", () => {
  const first = openIdentitySlot("eva-pharma", "brand|ingredient|10mg|tablet|20");
  const same = openIdentitySlot("eva-pharma", "brand|ingredient|10mg|tablet|20");
  const otherProduct = openIdentitySlot("eva-pharma", "brand|ingredient|10mg|tablet|30");
  const otherCompany = openIdentitySlot("other-co", "brand|ingredient|10mg|tablet|20");
  assert.match(first, /^[a-f0-9]{64}$/);
  assert.equal(first, same);
  assert.notEqual(first, otherProduct);
  assert.notEqual(first, otherCompany);
  const closed = closedIdentitySlot(first, "rejected", "doc-1");
  assert.match(closed, /^[a-f0-9]{64}$/);
  assert.notEqual(closed, first);
  assert.equal(closed, closedIdentitySlot(first, "rejected", "doc-1"));
  assert.notEqual(closed, closedIdentitySlot(first, "withdrawn", "doc-1"));
});
