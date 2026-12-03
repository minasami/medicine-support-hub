import test from "node:test";
import assert from "node:assert/strict";
import {
  ADMIN_ONLY_DONE,
  UNVERIFIED_COMPANY_NOTICE,
  UNVERIFIED_DONE,
  orderCardCopy,
  publicEmail,
  publicPhone,
  publicWebsite,
  toPublicCompanyContact,
} from "./company-profile-view.ts";

const verified = { verification_status: "verified", is_public: true };

test("contact is null unless the profile is verified AND public", () => {
  const fields = { contact_email: "info@acme.example", mobile_phone: "+20 100 000 0000" };
  assert.equal(toPublicCompanyContact(null), null);
  assert.equal(toPublicCompanyContact(undefined), null);
  assert.equal(toPublicCompanyContact({ ...fields, verification_status: "verified", is_public: false }), null);
  assert.equal(toPublicCompanyContact({ ...fields, verification_status: "pending", is_public: true }), null);
  assert.equal(toPublicCompanyContact({ ...fields, verification_status: "encyclopedia", is_public: true }), null);
  assert.equal(toPublicCompanyContact({ ...fields, verification_status: "Verified", is_public: true }), null);
  assert.equal(toPublicCompanyContact({ ...fields, verification_status: "verified", is_public: "true" }), null);
  assert.ok(toPublicCompanyContact({ ...fields, ...verified }));
});

test("empty or invalid fields are omitted, never replaced with placeholders", () => {
  assert.equal(toPublicCompanyContact({ ...verified }), null);
  assert.equal(
    toPublicCompanyContact({ ...verified, contact_email: "not-an-email", mobile_phone: "abc", website_url: "javascript:alert(1)" }),
    null,
  );
  const c = toPublicCompanyContact({ ...verified, contact_email: "Info@Acme.Example " });
  assert.equal(c?.email, "info@acme.example");
  assert.equal(c?.phone, "");
  assert.equal(c?.address, "");
  assert.equal(c?.website, "");
});

test("address prefers full_address, else city and country, no dangling commas", () => {
  assert.equal(toPublicCompanyContact({ ...verified, full_address: "1 Nile St,\nGiza", city: "Cairo" })?.address, "1 Nile St, Giza");
  assert.equal(toPublicCompanyContact({ ...verified, city: "Cairo", country: "Egypt" })?.address, "Cairo, Egypt");
  assert.equal(toPublicCompanyContact({ ...verified, country: "Egypt" })?.address, "Egypt");
  assert.equal(toPublicCompanyContact({ ...verified, full_address: "x".repeat(500) })?.address.length, 300);
});

test("whatsapp follows whatsapp_same_as_mobile and is digits-only for wa.me", () => {
  const same = toPublicCompanyContact({ ...verified, mobile_phone: "+20 100-000-0000", whatsapp_phone: "0111 222 3333", whatsapp_same_as_mobile: true });
  assert.equal(same?.whatsapp, "+20 100-000-0000");
  assert.equal(same?.whatsappDigits, "201000000000");
  assert.equal(same?.phoneHref, "+201000000000");
  const own = toPublicCompanyContact({ ...verified, mobile_phone: "+20 100-000-0000", whatsapp_phone: "0111 222 3333", whatsapp_same_as_mobile: false });
  assert.equal(own?.whatsapp, "0111 222 3333");
  assert.equal(own?.whatsappDigits, "01112223333");
  const none = toPublicCompanyContact({ ...verified, mobile_phone: "+20 100-000-0000", whatsapp_same_as_mobile: false });
  assert.equal(none?.whatsapp, "");
});

test("phone rejects letters, injected text and out-of-range lengths", () => {
  assert.equal(publicPhone("+20 100 000 0000")?.href, "+201000000000");
  assert.equal(publicPhone("(02) 2345-6789")?.href, "0223456789");
  for (const bad of ["", "call me", "123456", "1".repeat(16), "+20 100; DROP", "tel:123456789"]) assert.equal(publicPhone(bad), null, bad);
});

test("website allows only http(s) without credentials", () => {
  assert.equal(publicWebsite("https://www.acme.example/about")?.host, "acme.example");
  assert.equal(publicWebsite("acme.example")?.href, "https://acme.example/");
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "ftp://acme.example", "https://user:pw@acme.example", "https://localhost", "", "http://"]) {
    assert.equal(publicWebsite(bad), null, bad);
  }
});

test("email validation mirrors the server's recipient check", () => {
  assert.equal(publicEmail("a@b.co"), "a@b.co");
  for (const bad of ["a@b", "a b@c.de", "<a>@b.co", "a@b.co, c@d.co", "x".repeat(250) + "@b.co"]) assert.equal(publicEmail(bad), "", bad);
});

test("order card copy: verified keeps existing copy; others never promise forwarding to the company", () => {
  assert.deepEqual(orderCardCopy("verified"), { notice: null, submitLabel: null, savedNotForwarded: null });
  const unverified = orderCardCopy("unverified");
  assert.equal(unverified.notice, UNVERIFIED_COMPANY_NOTICE);
  assert.equal(unverified.savedNotForwarded, UNVERIFIED_DONE);
  assert.equal(orderCardCopy("unknown").savedNotForwarded, ADMIN_ONLY_DONE);
  for (const state of ["unverified", "unknown"] as const) {
    const copy = orderCardCopy(state);
    for (const pair of [copy.notice, copy.submitLabel, copy.savedNotForwarded]) {
      assert.ok(pair && pair[0].length > 5 && pair[1].length > 5, "AR and EN present");
      assert.match(pair[1], /[\u0600-\u06FF]/, "Arabic text");
      assert.doesNotMatch(pair[0], /will (be )?forward|forwarded to the company|is verified|are verified/i);
    }
  }
  assert.match(UNVERIFIED_COMPANY_NOTICE[0], /does not have a verified/);
});
