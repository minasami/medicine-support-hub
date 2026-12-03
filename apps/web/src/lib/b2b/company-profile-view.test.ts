import test from "node:test";
import assert from "node:assert/strict";
import {
  ADMIN_ONLY_DONE,
  UNVERIFIED_COMPANY_NOTICE,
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

test("phone and WhatsApp stay hidden unless publish_contact_phones is strictly true", () => {
  const base = { ...verified, contact_email: "info@acme.example", mobile_phone: "+20 100-000-0000", whatsapp_phone: "+20 111 222 3333" };
  const hidden = toPublicCompanyContact({ ...base, publish_contact_phones: false });
  assert.equal(hidden?.email, "info@acme.example");
  assert.equal(hidden?.phone, "");
  assert.equal(hidden?.whatsapp, "");
  const missing = toPublicCompanyContact({ ...base, publish_contact_phones: "true" });
  assert.equal(missing?.phone, "");
  const omitted = toPublicCompanyContact(base);
  assert.equal(omitted?.phone, "");
  const shown = toPublicCompanyContact({ ...base, publish_contact_phones: true });
  assert.equal(shown?.phone, "+20 100-000-0000");
  assert.equal(shown?.whatsapp, "+20 111 222 3333");
});

test("whatsapp follows whatsapp_same_as_mobile; wa.me link only for explicit international numbers", () => {
  const same = toPublicCompanyContact({ ...verified, publish_contact_phones: true, mobile_phone: "+20 100-000-0000", whatsapp_phone: "0111 222 3333", whatsapp_same_as_mobile: true });
  assert.equal(same?.whatsapp, "+20 100-000-0000");
  assert.equal(same?.whatsappDigits, "201000000000");
  assert.equal(same?.phoneHref, "+201000000000");
  // A local number is shown as text but never turned into a (broken) wa.me link.
  const local = toPublicCompanyContact({ ...verified, publish_contact_phones: true, mobile_phone: "+20 100-000-0000", whatsapp_phone: "0111 222 3333", whatsapp_same_as_mobile: false });
  assert.equal(local?.whatsapp, "0111 222 3333");
  assert.equal(local?.whatsappDigits, "");
  const zeroZero = toPublicCompanyContact({ ...verified, publish_contact_phones: true, whatsapp_phone: "0020 100 000 0000", whatsapp_same_as_mobile: false });
  assert.equal(zeroZero?.whatsappDigits, "201000000000");
  assert.equal(toPublicCompanyContact({ ...verified, publish_contact_phones: true, whatsapp_phone: "+0020 100 000 0000", whatsapp_same_as_mobile: false })?.whatsappDigits, "");
  assert.equal(toPublicCompanyContact({ ...verified, publish_contact_phones: true, whatsapp_phone: "00020 100 000 0000", whatsapp_same_as_mobile: false })?.whatsappDigits, "");
  const none = toPublicCompanyContact({ ...verified, publish_contact_phones: true, mobile_phone: "+20 100-000-0000", whatsapp_same_as_mobile: false });
  assert.equal(none?.whatsapp, "");
});

test("non-string profile values never render as [object Object] / true", () => {
  const c = toPublicCompanyContact({ ...verified, full_address: { a: 1 }, city: true, country: ["x"], contact_email: "a@b.co" });
  assert.equal(c?.address, "");
  assert.equal(c?.email, "a@b.co");
});

test("phone rejects letters, injected text and out-of-range lengths", () => {
  assert.equal(publicPhone("+20 100 000 0000")?.href, "+201000000000");
  assert.equal(publicPhone("(02) 2345-6789")?.href, "0223456789");
  for (const bad of ["", "call me", "123456", "1".repeat(16), "+20 100; DROP", "tel:123456789"]) assert.equal(publicPhone(bad), null, bad);
});

test("website allows only http(s) without credentials", () => {
  assert.equal(publicWebsite("https://www.acme.example/about")?.host, "acme.example");
  assert.equal(publicWebsite("acme.example")?.href, "https://acme.example/");
  assert.equal(publicWebsite("https://www.com/")?.host, "www.com");
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "ftp://acme.example", "https://user:pw@acme.example", "https://localhost", "http://127.0.0.1", "https://192.168.1.1", "", "http://", "www.", "https://www.", "https://.example", "https://example."]) {
    assert.equal(publicWebsite(bad), null, bad);
  }
});

test("email validation is mailto-safe (no parameter injection)", () => {
  assert.equal(publicEmail("Info@Acme.Example "), "info@acme.example");
  assert.equal(publicEmail("first.last+tag@sub.acme.example"), "first.last+tag@sub.acme.example");
  for (const bad of [
    "a@b", "a b@c.de", "<a>@b.co", "a@b.co, c@d.co", "x".repeat(250) + "@b.co",
    "info@acme.example?bcc=evil@x.co", "info@acme.example&subject=x", "info@acme.example#x", "in?fo@acme.example",
    "info%40x@acme.example", "info@acme.example;a@b.co", "info@-acme.example", "info@acme..example", "a@b@c.de", "info@acme.example/x", ".a@b.co", "a.@b.co", "a..b@b.co",
  ]) assert.equal(publicEmail(bad), "", bad);
});

test("order card copy: verified keeps existing copy; others never promise forwarding to the company", () => {
  assert.deepEqual(orderCardCopy("verified", true), { notice: null, submitLabel: null, savedNotForwarded: null });
  assert.notEqual(orderCardCopy("verified").notice, null);
  assert.equal(orderCardCopy("unverified").notice, UNVERIFIED_COMPANY_NOTICE);
  assert.equal(orderCardCopy("unverified").savedNotForwarded, ADMIN_ONLY_DONE);
  const states = [["unverified", true], ["unknown", true], ["loading", true], ["verified", false]] as const;
  const seen = new Set<string>();
  for (const [state, hasEmail] of states) {
    const copy = orderCardCopy(state, hasEmail);
    seen.add(copy.notice![0]);
    for (const pair of [copy.notice, copy.submitLabel, copy.savedNotForwarded]) {
      assert.ok(pair && pair[0].length > 5 && pair[1].length > 5, "AR and EN present");
      assert.match(pair[1], /[\u0600-\u06FF]/, "Arabic text");
      assert.doesNotMatch(pair[0], /will (be )?forward|forwarded to the company|is verified|are verified|sent to the company automatically/i);
      assert.doesNotMatch(pair[0], /(buy|purchase|checkout|cart)\b/i);
    }
    assert.match(copy.notice![0], /does not sell medicines and takes no payment/);
  }
  assert.equal(seen.size, 4, "each state has its own notice");
  // The state the page starts in must make no claim about the company.
  assert.doesNotMatch(orderCardCopy("loading").notice![0], /does not have a verified|could not check/);
  assert.match(UNVERIFIED_COMPANY_NOTICE[0], /not yet verified on MedS Hub \(pending verification\)/);
  assert.match(UNVERIFIED_COMPANY_NOTICE[1], /غير موثّقة بعد/);
  assert.match(UNVERIFIED_COMPANY_NOTICE[0], /goes to the MedS Hub team only and is not sent to the company/);
  // Do not imply an in-progress review when we have no evidence of one.
  assert.doesNotMatch(UNVERIFIED_COMPANY_NOTICE[0], /under review|being verified|verification process|we are verifying/i);
  // unknown/loading stay conditional because the lookup may later resolve to a verified public profile.
  assert.match(orderCardCopy("unknown").notice![0], /only if the company has a verified public profile/);
  assert.match(orderCardCopy("loading").notice![0], /only if the company has a verified public profile/);
});
