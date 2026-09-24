import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isProfessionalOperation,
  profileChecklist,
  skillOverlap,
} from "./pharmalink.ts";

test("new graduates can complete a profile without employment, ratings or verification", () => {
  assert.equal(profileChecklist(null).filter((item) => item.done).length, 0);
  assert.ok(
    profileChecklist({
      full_name: "Mina",
      professional_type: "pharmacist",
      headline: "Graduate",
      summary: "Looking for my first role",
      city: "Cairo",
      country: "Egypt",
      skills: ["Excel"],
    }).every((item) => item.done),
  );
});

test("whitespace does not count as saved profile information", () => {
  assert.ok(
    profileChecklist({
      full_name: " ",
      professional_type: " ",
      headline: " ",
      summary: null,
      city: " ",
      country: "Egypt",
      skills: [" "],
    }).every((item) => !item.done),
  );
});

test("skill evidence is deduplicated, Unicode normalized and case insensitive", () => {
  assert.deepEqual(
    skillOverlap(
      [" excel ", "عروض علمية", "Veeva CRM"],
      ["EXCEL", "excel", "عروض علمية", "Veeva   CRM", "Salesforce", " "],
    ),
    {
      shared: ["EXCEL", "عروض علمية", "Veeva   CRM"],
      notListed: ["Salesforce"],
    },
  );
  assert.deepEqual(skillOverlap(["Ｅｘｃｅｌ"], ["Excel"]), {
    shared: ["Excel"],
    notListed: [],
  });
  assert.deepEqual(skillOverlap([], []), { shared: [], notListed: [] });
});

test("missing skills remain missing evidence, not an inferred negative rating", () => {
  assert.deepEqual(skillOverlap(["JavaScript"], ["Java", "Excel"]), {
    shared: [],
    notListed: ["Java", "Excel"],
  });
});

test("all current careers operations are blocked before the legacy empty-success interceptor", () => {
  for (const table of [
    "professional_profiles",
    "professional_employment_records",
    "professional_job_posts",
    "professional_job_applications",
    "professional_endorsements",
    "employment_verification_requests",
  ]) {
    assert.equal(
      isProfessionalOperation(`/rest/v1/${table}?select=*&id=eq.123`),
      true,
    );
    assert.equal(isProfessionalOperation(`/rest/v1/${table}`), true);
  }
  for (const rpc of [
    "review_employment_verification",
    "review_professional_job_application",
  ]) {
    assert.equal(isProfessionalOperation(`/rest/v1/rpc/${rpc}`), true);
  }
  for (const path of [
    "/rest/v1/medicines",
    "/rest/v1/industry_company_profiles",
    "/rest/v1/organization_members",
    "/industry/eptts",
    "/rest/v1/profiles",
    "/rest/v1/professional_profiles_archive",
  ]) {
    assert.equal(isProfessionalOperation(path), false);
  }
});
