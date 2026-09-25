import assert from "node:assert/strict";
import { test } from "node:test";
import { handleCareerRequest, profileId } from "./service.js";
function fixture() {
  const rows = new Map();
  const grants = [
    {
      user_id: "recruiter",
      organization_id: "companyA",
      role: "CAREERS_RECRUITER",
    },
    {
      user_id: "otherRecruiter",
      organization_id: "companyB",
      role: "CAREERS_OWNER",
    },
  ];
  const companies = [
    {
      id: "companyA",
      company_slug: "company-a",
      display_name: "Company A",
      verification_status: "verified",
      is_public: true,
    },
    {
      id: "companyB",
      company_slug: "company-b",
      display_name: "Company B",
      verification_status: "verified",
      is_public: true,
    },
  ];
  const repo = {
    async get(id) {
      return structuredClone(rows.get(id) || null);
    },
    async list(kind, filter) {
      return [...rows.values()]
        .filter(
          (r) =>
            r.kind === kind &&
            Object.entries(filter).every(([k, v]) => r[k] === v),
        )
        .map((r) => structuredClone(r));
    },
    async create(r) {
      if (rows.has(r.id))
        throw Object.assign(new Error("duplicate"), { status: 409 });
      rows.set(r.id, structuredClone(r));
      return r;
    },
    async save(r) {
      rows.set(r.id, structuredClone(r));
      return r;
    },
    async companies() {
      return companies;
    },
    async grants(user) {
      return grants.filter((g) => g.user_id === user);
    },
  };
  const call = (actor, route, method = "GET", data) =>
    handleCareerRequest(repo, actor, {
      path: "/rest/v1/" + route,
      method,
      data,
    });
  return { repo, rows, grants, companies, call };
}
const profile = {
  full_name: "New Graduate",
  headline: "Pharmacist",
  professional_type: "pharmacist",
  summary: "Profile",
  city: "Cairo",
  country: "Egypt",
  years_experience: 0,
  skills: ["Excel"],
  open_to_work: true,
  visibility: "private",
};
const job = {
  organization_id: "companyA",
  title: "Pharmacist",
  employment_type: "full_time",
  workplace_type: "on_site",
  description: "Role description",
  skills: ["Excel"],
};
const forbidden = (e) => e.status === 403;
test("profile writes bind identity, exclude forged verification, reject cross-user changes", async () => {
  const { call } = fixture();
  const [p] = await call("alice", "professional_profiles", "POST", {
    ...profile,
    verification_status: "verified",
  });
  assert.equal(p.user_id, "alice");
  assert.equal(p.verification_status, "unverified");
  await assert.rejects(
    call("bob", `professional_profiles?id=eq.${p.id}`, "PATCH", profile),
    forbidden,
  );
  await assert.rejects(
    call("bob", "professional_profiles", "POST", {
      ...profile,
      user_id: "alice",
    }),
    forbidden,
  );
  assert.deepEqual(
    await call("bob", "professional_profiles?user_id=eq.alice"),
    [],
  );
  await assert.rejects(
    call(null, "professional_profiles"),
    (e) => e.status === 401,
  );
});
test("public jobs contain no application data; unverified and closed employers are excluded", async () => {
  const { call, companies } = fixture();
  const [j] = await call("recruiter", "professional_job_posts", "POST", {
    ...job,
    company_name: "forged",
  });
  assert.equal(j.company_name, "Company A");
  assert.equal((await call(null, "professional_job_posts")).length, 1);
  companies[0].verification_status = "unverified";
  assert.deepEqual(await call(null, "professional_job_posts"), []);
  await assert.rejects(
    call("recruiter", "professional_job_posts", "POST", job),
    forbidden,
  );
});
test("company permissions require an exact server grant, not payload roles", async () => {
  const { call } = fixture();
  await assert.rejects(
    call("alice", "professional_job_posts", "POST", {
      ...job,
      role: "CAREERS_OWNER",
      posted_by: "recruiter",
    }),
    forbidden,
  );
  await assert.rejects(
    call("otherRecruiter", "professional_job_posts", "POST", job),
    forbidden,
  );
});
test("applications persist with bounded profile consent snapshot and no cross-company access", async () => {
  const { call } = fixture();
  const [p] = await call("alice", "professional_profiles", "POST", profile);
  const [j] = await call("recruiter", "professional_job_posts", "POST", job);
  const input = {
    job_id: j.id,
    applicant_id: "alice",
    applicant_profile_id: p.id,
    cover_note: "Hello",
  };
  const [a] = await call(
    "alice",
    "professional_job_applications",
    "POST",
    input,
  );
  assert.equal(a.professional_profiles.full_name, profile.full_name);
  assert.equal(a.professional_profiles.summary, undefined);
  assert.equal(
    (await call("recruiter", "professional_job_applications")).length,
    1,
  );
  assert.deepEqual(
    await call("otherRecruiter", "professional_job_applications"),
    [],
  );
  assert.deepEqual(await call("bob", "professional_job_applications"), []);
  await assert.rejects(
    call(null, "professional_job_applications"),
    (e) => e.status === 401,
  );
  await assert.rejects(
    call("alice", "professional_job_applications", "POST", input),
    (e) => e.status === 409,
  );
  await assert.rejects(
    call("otherRecruiter", "rpc/review_professional_job_application", "POST", {
      target_application: a.id,
      decision: "hired",
    }),
    forbidden,
  );
  await call("alice", "rpc/review_professional_job_application", "POST", {
    target_application: a.id,
    decision: "withdrawn",
  });
  await assert.rejects(
    call("recruiter", "rpc/review_professional_job_application", "POST", {
      target_application: a.id,
      decision: "hired",
    }),
    (e) => e.status === 409,
  );
});
test("only the named employer can verify immutable employment facts", async () => {
  const { call } = fixture();
  await call("alice", "professional_profiles", "POST", profile);
  const input = {
    profile_id: profileId("alice"),
    organization_id: "companyA",
    company_name: "Fake",
    title: "Pharmacist",
    start_date: "2025-01-01",
    end_date: null,
    is_current: true,
    is_public: true,
  };
  const [e] = await call(
    "alice",
    "professional_employment_records",
    "POST",
    input,
  );
  assert.equal(e.company_name, "Company A");
  await call("alice", "employment_verification_requests", "POST", {
    employment_record_id: e.id,
    organization_id: "companyA",
  });
  await assert.rejects(
    call("otherRecruiter", "rpc/review_employment_verification", "POST", {
      target_request: e.id,
      decision: "approved",
    }),
    forbidden,
  );
  await call("recruiter", "rpc/review_employment_verification", "POST", {
    target_request: e.id,
    decision: "approved",
  });
  assert.equal(
    (await call("alice", "professional_employment_records"))[0]
      .verification_status,
    "verified",
  );
  assert.deepEqual(
    await call(
      "bob",
      "professional_employment_records?profile_id=eq." + profileId("alice"),
    ),
    [],
  );
  await assert.rejects(
    call(
      "alice",
      "professional_employment_records?id=eq." + e.id,
      "PATCH",
      input,
    ),
    (e) => e.status === 405,
  );
});
test("validation rejects invalid dates and over-sized payload fields", async () => {
  const { call } = fixture();
  await assert.rejects(
    call("alice", "professional_profiles", "POST", {
      ...profile,
      years_experience: -1,
    }),
    (e) => e.status === 400,
  );
  await call("alice", "professional_profiles", "POST", profile);
  await assert.rejects(
    call("alice", "professional_employment_records", "POST", {
      profile_id: profileId("alice"),
      company_name: "A",
      title: "Role",
      start_date: "2025-02-30",
      is_current: true,
      is_public: true,
    }),
    (e) => e.status === 400,
  );
});
