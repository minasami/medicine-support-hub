import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  classifyCompanyProfileDocument,
  COMPANY_SUBDOMAIN_ALIASES,
  companyCanonicalUrl,
  companySlugForSubdomainLabel,
  parseCompanySubdomainHost,
  resolveCompanySubdomain,
  RESERVED_COMPANY_SUBDOMAINS,
} from "./company-subdomain.ts";

describe("company subdomain host parsing", () => {
  it("ignores the apex, www, localhost, Capacitor, and multi-label hosts", () => {
    for (const host of [
      "",
      "medicinesupport.app",
      "www.medicinesupport.app",
      "localhost",
      "127.0.0.1",
      "app.medicinesupport.local",
      "foo.bar.medicinesupport.app",
      "example.com",
      "maran.example.com",
    ]) {
      assert.deepEqual(parseCompanySubdomainHost(host), { kind: "not-tenant" }, host);
    }
  });

  it("reserves infra labels used in repo and DNS, including appwrite and mcp", () => {
    for (const label of ["www", "api", "appwrite", "mcp", "mail", "app", "admin", "staging"]) {
      assert.ok(RESERVED_COMPANY_SUBDOMAINS.has(label), label);
      assert.deepEqual(
        parseCompanySubdomainHost(`${label}.medicinesupport.app`),
        { kind: "not-tenant" },
        label,
      );
    }
  });

  it("accepts a single company label, with or without a trailing dot or port", () => {
    assert.deepEqual(parseCompanySubdomainHost("maran.medicinesupport.app"), {
      kind: "candidate",
      label: "maran",
    });
    assert.deepEqual(parseCompanySubdomainHost("EVAPharma.medicinesupport.app."), {
      kind: "candidate",
      label: "evapharma",
    });
    assert.deepEqual(parseCompanySubdomainHost("soul-pharma.medicinesupport.app:443"), {
      kind: "candidate",
      label: "soul-pharma",
    });
  });

  it("rejects malformed labels", () => {
    assert.deepEqual(parseCompanySubdomainHost("-bad.medicinesupport.app"), { kind: "not-tenant" });
    assert.deepEqual(parseCompanySubdomainHost("bad-.medicinesupport.app"), { kind: "not-tenant" });
  });
});

describe("company subdomain aliases and resolution", () => {
  it("maps compact marketing hosts to existing slugs", () => {
    assert.equal(COMPANY_SUBDOMAIN_ALIASES.maran, "maran-assa");
    assert.equal(COMPANY_SUBDOMAIN_ALIASES.evapharma, "eva-pharma");
    assert.equal(COMPANY_SUBDOMAIN_ALIASES.soulpharma, "soul-pharma");
    assert.equal(companySlugForSubdomainLabel("maran"), "maran-assa");
    assert.equal(companySlugForSubdomainLabel("evapharma"), "eva-pharma");
    assert.equal(companySlugForSubdomainLabel("soulpharma"), "soul-pharma");
    assert.equal(companySlugForSubdomainLabel("eva-pharma"), "eva-pharma");
    assert.equal(companySlugForSubdomainLabel("maran-assa"), "maran-assa");
  });

  it("points canonicals at the apex trailing-slash company URL, never a subdomain", () => {
    assert.equal(
      companyCanonicalUrl("maran-assa"),
      "https://medicinesupport.app/companies/maran-assa/",
    );
    assert.equal(
      companyCanonicalUrl("eva-pharma"),
      "https://medicinesupport.app/companies/eva-pharma/",
    );
    assert.doesNotMatch(companyCanonicalUrl("soul-pharma"), /soulpharma\.medicinesupport/);
  });

  it("resolves a catalog hit with one capped slug lookup and skips reserved hosts", async () => {
    const queried: string[] = [];
    const lookup = async (slug: string) => {
      queried.push(slug);
      return slug === "maran-assa" ? "found" : "missing";
    };
    assert.deepEqual(await resolveCompanySubdomain("www.medicinesupport.app", lookup), {
      status: "not-tenant",
    });
    assert.deepEqual(await resolveCompanySubdomain("appwrite.medicinesupport.app", lookup), {
      status: "not-tenant",
    });
    assert.deepEqual(await resolveCompanySubdomain("maran.medicinesupport.app", lookup), {
      status: "resolved",
      slug: "maran-assa",
      label: "maran",
    });
    assert.deepEqual(queried, ["maran-assa"]);
  });

  it("keeps Eva and Soul pages even when company_profiles has no row, and 404s unknown subs", async () => {
    const miss = async () => "missing" as const;
    assert.deepEqual(await resolveCompanySubdomain("evapharma.medicinesupport.app", miss), {
      status: "resolved",
      slug: "eva-pharma",
      label: "evapharma",
    });
    assert.deepEqual(await resolveCompanySubdomain("soulpharma.medicinesupport.app", miss), {
      status: "resolved",
      slug: "soul-pharma",
      label: "soulpharma",
    });
    assert.deepEqual(await resolveCompanySubdomain("unknownco.medicinesupport.app", miss), {
      status: "not-found",
      label: "unknownco",
      attemptedSlug: "unknownco",
    });
  });

  it("does not treat spoofed or hyphen-stripped lookalikes as Eva or Soul", async () => {
    const miss = async () => "missing" as const;
    for (const host of [
      "fake-soul-pharma.medicinesupport.app",
      "s-o-u-l-p-h-a-r-m-a.medicinesupport.app",
      "e-v-a-p-h-a-r-m-a.medicinesupport.app",
      "eva--pharma.medicinesupport.app",
    ]) {
      const result = await resolveCompanySubdomain(host, miss);
      assert.equal(result.status, "not-found", host);
    }
  });

  it("does not treat a private catalog row as a published company, including Eva and Soul", async () => {
    const privatized = async () => "private" as const;
    assert.equal((await resolveCompanySubdomain("hidden.medicinesupport.app", privatized)).status, "not-found");
    assert.equal((await resolveCompanySubdomain("evapharma.medicinesupport.app", privatized)).status, "not-found");
    assert.equal((await resolveCompanySubdomain("soulpharma.medicinesupport.app", privatized)).status, "not-found");
  });

  it("fails closed when the catalog lookup errors, including Eva and Soul", async () => {
    const failing = async () => "error" as const;
    assert.equal((await resolveCompanySubdomain("evapharma.medicinesupport.app", failing)).status, "not-found");
    assert.equal((await resolveCompanySubdomain("soulpharma.medicinesupport.app", failing)).status, "not-found");
    assert.equal((await resolveCompanySubdomain("maran.medicinesupport.app", failing)).status, "not-found");
  });

  it("classifies catalog documents as found, private, or missing", () => {
    assert.equal(classifyCompanyProfileDocument(null, "maran-assa"), "missing");
    assert.equal(
      classifyCompanyProfileDocument({ company_slug: "other", display_name: "X", is_public: true }, "maran-assa"),
      "missing",
    );
    assert.equal(
      classifyCompanyProfileDocument({ company_slug: "maran-assa", display_name: "Maran Assa", is_public: true }, "maran-assa"),
      "found",
    );
    assert.equal(
      classifyCompanyProfileDocument({ company_slug: "eva-pharma", display_name: "EVA", is_public: false }, "eva-pharma"),
      "private",
    );
    assert.equal(
      classifyCompanyProfileDocument({ company_slug: "soul-pharma", display_name: "Soul", is_hidden: true }, "soul-pharma"),
      "private",
    );
    assert.equal(
      classifyCompanyProfileDocument({ company_slug: "maran-assa", display_name: "  ", is_public: true }, "maran-assa"),
      "private",
    );
  });
});
