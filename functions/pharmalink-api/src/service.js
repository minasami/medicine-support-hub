import { createHash, randomUUID } from "node:crypto";
export class ServiceError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (status, message) => {
  throw new ServiceError(status, message);
};
const text = (v, max, required = false) => {
  if (v == null && !required) return null;
  if (typeof v !== "string" || v.trim().length > max || (required && !v.trim()))
    fail(400, "Invalid text field");
  return v.trim() || null;
};
const choice = (v, options) =>
  options.includes(v) ? v : fail(400, "Invalid option");
const skills = (v) => {
  if (!Array.isArray(v) || v.length > 40)
    fail(400, "At most 40 skills are allowed");
  return [...new Set(v.map((s) => text(s, 80, true)))];
};
const bool = (v) => (typeof v === "boolean" ? v : fail(400, "Invalid boolean"));
const date = (v, required = false) => {
  if (!v && !required) return null;
  if (
    typeof v !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(v) ||
    !Number.isFinite(Date.parse(v)) ||
    new Date(v).toISOString().slice(0, 10) !== v
  )
    fail(400, "Invalid date");
  return v;
};
export const profileId = (user) =>
  "p_" + createHash("sha256").update(user).digest("hex").slice(0, 32);
export const applicationId = (user, job) =>
  "a_" +
  createHash("sha256")
    .update(JSON.stringify([user, job]))
    .digest("hex")
    .slice(0, 32);
const own = (record, actor) => {
  if (!actor || record.owner !== actor) fail(403, "Not allowed");
};
const signedIn = (actor) => {
  if (!actor) fail(401, "Please sign in");
};
const shape = (r) => ({
  ...r.data,
  id: r.id,
  created_at: r.createdAt,
  updated_at: r.updatedAt,
});
const activeJob = (r) =>
  r.status === "published" &&
  (!r.data.closes_at || Date.parse(r.data.closes_at) > Date.now());

/** All actor IDs come from a server-verified Appwrite account, never request JSON. */
export async function handleCareerRequest(repo, actor, request) {
  const method = request.method || "GET";
  const url = new URL(request.path, "https://internal.invalid");
  const route = url.pathname.replace(/^\/rest\/v1\//, "");
  const input = request.data || {};
  if (
    !["GET", "POST", "PATCH"].includes(method) ||
    typeof input !== "object" ||
    Array.isArray(input)
  )
    fail(400, "Invalid request");
  const idFilter = (name) => {
    const v = url.searchParams.get(name);
    return v?.startsWith("eq.") ? v.slice(3) : null;
  };
  const companies = async () =>
    (await repo.companies()).filter(
      (c) => c.verification_status === "verified" && c.is_public === true,
    );
  const memberships = async () => {
    signedIn(actor);
    const cs = await companies();
    const ids = new Set(cs.map((c) => c.id));
    return (await repo.grants(actor)).filter(
      (g) =>
        g.user_id === actor &&
        ["CAREERS_RECRUITER", "CAREERS_OWNER"].includes(g.role) &&
        ids.has(g.organization_id),
    );
  };
  const employer = async (org) => {
    if (!(await memberships()).some((g) => g.organization_id === org))
      fail(403, "Company recruiting access required");
    return (await companies()).find((c) => c.id === org);
  };
  const get = async (id, kind) => {
    if (!id || typeof id !== "string" || !/^[a-zA-Z0-9_.-]{1,36}$/.test(id))
      fail(400, "Invalid record");
    const r = await repo.get(id);
    if (!r || r.kind !== kind) fail(404, "Record not found");
    return r;
  };
  const create = (
    kind,
    data,
    {
      id = randomUUID(),
      org = "",
      parent = "",
      status = "",
      owner = actor,
    } = {},
  ) => repo.create({ id, kind, owner, org, parent, status, data });
  if (method === "GET" && route === "industry_company_profiles")
    return (await companies()).map((c) => ({ ...c, organization_id: c.id }));
  if (method === "GET" && route === "organization_members")
    return (await memberships()).map((g) => ({
      organization_id: g.organization_id,
      role: g.role,
      is_active: true,
    }));
  if (route === "professional_profiles") {
    signedIn(actor);
    if (method === "GET") {
      const r = await repo.get(profileId(actor));
      return r ? [shape(r)] : [];
    }
    const years = input.years_experience;
    if (!Number.isInteger(years) || years < 0 || years > 70)
      fail(400, "Invalid experience");
    if (input.user_id && input.user_id !== actor) fail(403, "Not allowed");
    const data = {
      user_id: actor,
      full_name: text(input.full_name, 150, true),
      headline: text(input.headline, 200),
      professional_type: choice(input.professional_type, [
        "medical_representative",
        "sales_representative",
        "pharmacist",
        "pharmacy_assistant",
        "product_manager",
        "medical_scientific_liaison",
        "specialist",
        "other",
      ]),
      summary: text(input.summary, 4000),
      city: text(input.city, 120),
      country: text(input.country, 120),
      years_experience: years,
      skills: skills(input.skills),
      open_to_work: bool(input.open_to_work),
      visibility: choice(input.visibility, ["public", "private"]),
      verification_status: "unverified",
    };
    const id = profileId(actor);
    if (method === "PATCH") {
      if (idFilter("id") !== id) fail(403, "Not allowed");
      const r = await get(id, "profile");
      own(r, actor);
      return [shape(await repo.save({ ...r, data }))];
    }
    return [shape(await create("profile", data, { id }))];
  }
  if (route === "professional_job_posts") {
    if (method === "GET") {
      const org = idFilter("organization_id");
      const rows = await repo.list("job", {
        status: "published",
        ...(org ? { org } : {}),
      });
      const cs = new Set((await companies()).map((c) => c.id));
      return rows
        .filter((r) => activeJob(r) && cs.has(r.org))
        .map((r) => {
          const { posted_by, ...publicData } = shape(r);
          return publicData;
        });
    }
    if (method !== "POST") fail(405, "Unsupported operation");
    const company = await employer(input.organization_id);
    const close = input.closes_at;
    if (
      close &&
      (!Number.isFinite(Date.parse(close)) || Date.parse(close) <= Date.now())
    )
      fail(400, "Closing date must be in the future");
    const data = {
      organization_id: company.id,
      company_profile_id: company.id,
      company_name: company.display_name,
      company_slug: company.company_slug,
      posted_by: actor,
      title: text(input.title, 180, true),
      employment_type: choice(input.employment_type, [
        "full_time",
        "part_time",
        "contract",
        "internship",
        "temporary",
      ]),
      workplace_type: choice(input.workplace_type, [
        "on_site",
        "hybrid",
        "remote",
      ]),
      city: text(input.city, 120),
      country: text(input.country, 120),
      description: text(input.description, 6000, true),
      requirements: text(input.requirements, 4000),
      skills: skills(input.skills),
      status: "published",
      published_at: new Date().toISOString(),
      closes_at: close ? new Date(close).toISOString() : null,
    };
    return [
      shape(
        await create("job", data, { org: company.id, status: "published" }),
      ),
    ];
  }
  if (route === "professional_employment_records") {
    signedIn(actor);
    if (method === "GET")
      return (await repo.list("employment", { owner: actor })).map(shape);
    if (method !== "POST")
      fail(405, "Editing verified history requires a new verification flow");
    const p = await get(profileId(actor), "profile");
    own(p, actor);
    if (input.profile_id !== p.id) fail(403, "Not allowed");
    const company = input.organization_id
      ? (await companies()).find((c) => c.id === input.organization_id)
      : null;
    if (input.organization_id && !company)
      fail(400, "Choose a verified company");
    const current = bool(input.is_current),
      start = date(input.start_date, true),
      end = current ? null : date(input.end_date);
    if (end && end < start) fail(400, "Employment end precedes start");
    const data = {
      profile_id: p.id,
      organization_id: company?.id || null,
      professional_name: p.data.full_name,
      company_name:
        company?.display_name || text(input.company_name, 180, true),
      title: text(input.title, 180, true),
      start_date: start,
      end_date: end,
      is_current: current,
      description: text(input.description, 4000),
      is_public: bool(input.is_public),
      verification_status: "self_reported",
    };
    if (input.request_verification === true) {
      if (!company) fail(400, "Choose a verified employer");
      data.verification_status = "pending";
      data.requester_note = text(input.requester_note, 1500);
      data.requested_at = new Date().toISOString();
    }
    return [
      shape(
        await create("employment", data, {
          org: company?.id || "",
          parent: p.id,
          status: data.verification_status,
        }),
      ),
    ];
  }
  if (route === "employment_verification_requests") {
    signedIn(actor);
    if (method === "GET") {
      const grants = await memberships();
      const map = new Map();
      for (const r of await repo.list("employment", { owner: actor }))
        if (r.data.requested_at) map.set(r.id, r);
      for (const g of grants)
        for (const r of await repo.list("employment", {
          org: g.organization_id,
        }))
          if (r.data.requested_at) map.set(r.id, r);
      return [...map.values()].map((r) => ({
        id: r.id,
        organization_id: r.org,
        status: r.status === "verified" ? "approved" : r.status,
        requester_note: r.data.requester_note,
        professional_employment_records: shape(r),
      }));
    }
    if (method !== "POST") fail(405, "Unsupported operation");
    const r = await get(input.employment_record_id, "employment");
    own(r, actor);
    if (
      !r.org ||
      r.org !== input.organization_id ||
      !(await companies()).some((c) => c.id === r.org)
    )
      fail(400, "Verified employer required");
    if (r.status !== "self_reported")
      fail(409, "Verification already requested");
    return [
      shape(
        await repo.save({
          ...r,
          status: "pending",
          data: {
            ...r.data,
            verification_status: "pending",
            requester_note: text(input.requester_note, 1500),
            requested_at: new Date().toISOString(),
          },
        }),
      ),
    ];
  }
  if (route === "rpc/review_employment_verification" && method === "POST") {
    const r = await get(input.target_request, "employment");
    await employer(r.org);
    if (r.owner === actor) fail(403, "You cannot verify your own employment");
    if (r.status !== "pending") fail(409, "Request already reviewed");
    const decision = choice(input.decision, ["approved", "declined"]);
    const status = decision === "approved" ? "verified" : "declined";
    await repo.save({
      ...r,
      status,
      data: {
        ...r.data,
        verification_status: status,
        verified_by: actor,
        verified_at: new Date().toISOString(),
      },
    });
    return { ok: true };
  }
  if (route === "professional_job_applications") {
    signedIn(actor);
    if (method === "GET") {
      const grants = await memberships(),
        map = new Map();
      for (const r of await repo.list("application", { owner: actor }))
        map.set(r.id, r);
      for (const g of grants)
        for (const r of await repo.list("application", {
          org: g.organization_id,
        }))
          map.set(r.id, r);
      return [...map.values()].map(shape);
    }
    if (method !== "POST") fail(405, "Unsupported operation");
    const p = await get(profileId(actor), "profile"),
      job = await get(input.job_id, "job");
    own(p, actor);
    if (input.applicant_id !== actor || input.applicant_profile_id !== p.id)
      fail(403, "Not allowed");
    if (!activeJob(job) || !(await companies()).some((c) => c.id === job.org))
      fail(409, "This vacancy is closed");
    const data = {
      job_id: job.id,
      applicant_profile_id: p.id,
      applicant_id: actor,
      status: "submitted",
      cover_note: text(input.cover_note, 4000),
      professional_job_posts: {
        title: job.data.title,
        company_name: job.data.company_name,
        city: job.data.city,
        country: job.data.country,
        organization_id: job.org,
      },
      professional_profiles: {
        full_name: p.data.full_name,
        headline: p.data.headline,
        professional_type: p.data.professional_type,
      },
    };
    return [
      shape(
        await create("application", data, {
          id: applicationId(actor, job.id),
          org: job.org,
          parent: job.id,
          status: "submitted",
        }),
      ),
    ];
  }
  if (
    route === "rpc/review_professional_job_application" &&
    method === "POST"
  ) {
    signedIn(actor);
    const r = await get(input.target_application, "application");
    const decision = choice(input.decision, [
      "reviewing",
      "shortlisted",
      "interview",
      "accepted",
      "declined",
      "withdrawn",
      "hired",
    ]);
    if (["withdrawn", "declined", "hired"].includes(r.status))
      fail(409, "Application is already closed");
    if (decision === "withdrawn") own(r, actor);
    else {
      await employer(r.org);
      if (r.owner === actor)
        fail(403, "You cannot review your own application");
    }
    await repo.save({
      ...r,
      status: decision,
      data: {
        ...r.data,
        status: decision,
        reviewed_by: actor,
        reviewed_at: new Date().toISOString(),
      },
    });
    return { ok: true };
  }
  fail(404, "Unsupported careers operation");
}
