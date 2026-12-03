import test from "node:test";
import assert from "node:assert/strict";
import {
  EMPLOYER_COMPANY_ID, EMPLOYER_MODEL, EMPLOYER_TERMS_VERSION, PUBLIC_JOB_FIELDS, employerSubmitBody, publicEmployerJob, requirementLines, validateEmployerForm,
  type EmployerJobForm,
} from "./employer.ts";

const FORM: EmployerJobForm = {
  company_name: "Nile Pharmacy Group", contact_name: "Sara Adel", contact_email: "sara@nile-pharma.example", title: "Community pharmacist",
  city: "Alexandria", requirements: "BPharm\nSyndicate licence", employment_type: "full_time", workplace_type: "on_site", consent: true,
};

test("client validation: valid form passes", () => assert.deepEqual(validateEmployerForm(FORM), {}));
test("client validation: each required field and consent", () => {
  assert.equal(validateEmployerForm({ ...FORM, company_name: "" }).company_name, "length");
  assert.equal(validateEmployerForm({ ...FORM, contact_name: " " }).contact_name, "length");
  assert.equal(validateEmployerForm({ ...FORM, title: "ab" }).title, "length");
  assert.equal(validateEmployerForm({ ...FORM, city: "" }).city, "length");
  assert.equal(validateEmployerForm({ ...FORM, contact_email: "x@y" }).contact_email, "invalid");
  assert.equal(validateEmployerForm({ ...FORM, requirements: "\n \n" }).requirements, "required");
  assert.equal(validateEmployerForm({ ...FORM, requirements: Array.from({ length: 9 }, (_, i) => `r${i}`).join("\n") }).requirements, "too_many");
  assert.equal(validateEmployerForm({ ...FORM, consent: false }).consent, "required");
});
test("requirements: one per line, deduplicated, tags stripped", () => {
  assert.deepEqual(requirementLines("BPharm\n bpharm \n<b>Licence</b>\n\n"), ["BPharm", "Licence"]);
});
test("submit body carries only form fields + terms version", () => {
  const body = employerSubmitBody(FORM);
  assert.deepEqual(Object.keys(body).sort(), ["city", "company_name", "consent", "contact_email", "contact_name", "employment_type", "requirements", "terms_version", "title", "workplace_type"]);
  assert.equal(body.terms_version, EMPLOYER_TERMS_VERSION);
});
test("only approved, open, unheld employer jobs reach /jobs", () => {
  const base = { $id: "j1", company_id: EMPLOYER_COMPANY_ID, status: "published", title: "T", company_name: "C", requirements: "- a\n- b", posted_by: "u1" };
  const v = publicEmployerJob(base);
  assert.ok(v);
  assert.deepEqual(v!.requirements, ["a", "b"]);
  assert.equal((v as Record<string, unknown>).posted_by, undefined);
  assert.equal(publicEmployerJob({ ...base, company_id: "acme" }), null);
  assert.equal(publicEmployerJob({ ...base, held: true }), null);
  assert.equal(publicEmployerJob({ ...base, status: "closed" }), null);
  assert.equal(publicEmployerJob({ ...base, closes_at: "2000-01-01T00:00:00.000Z" }), null);
  assert.ok(!PUBLIC_JOB_FIELDS.includes("posted_by" as never));
});
test("model copy states the three terms honestly in both languages", () => {
  const en = EMPLOYER_MODEL.map(([e]) => e).join(" ");
  const ar = EMPLOYER_MODEL.map(([, a]) => a).join(" ");
  assert.match(en, /free/);
  assert.match(en, /15% of the hired person's first month's salary/);
  assert.match(en, /only after a confirmed hire/);
  assert.match(en, /no upfront payment/);
  assert.match(ar, /15%/);
  assert.match(ar, /مقدم/);
  assert.doesNotMatch(en + ar, /\d{2,}\+|guarantee|verified|مضمون/i);
});
