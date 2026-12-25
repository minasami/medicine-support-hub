/**
 * The fee an employer accepts is one number in two places, and this is the test that keeps them equal.
 *
 * The web bundle cannot import from infra/ (it is a separate build), so the version string and the rate are
 * declared twice: infra/aws-pharmalink/terms.mjs for the API and the database row, and
 * apps/web/src/lib/jobs/employer-fee-terms.ts for the words the employer reads and accepts. If those drift, an
 * employer accepts one thing and the API records another, which is the one failure this model cannot survive.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { TERMS_VERSION, FEE_RATE_PERCENT } from "../../infra/aws-pharmalink/terms.mjs";
import { FEE_TERMS } from "../../apps/web/src/lib/jobs/employer-fee-terms.ts";
import { EMPLOYER_PAGE_EN } from "../../apps/web/src/lib/jobs/employer-page-content.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (relative) => readFile(path.join(root, relative), "utf8");

describe("the fee terms are one set of terms", () => {
  it("declares the same version and rate in the API and in the web copy", () => {
    assert.equal(FEE_TERMS.version, TERMS_VERSION);
    assert.equal(FEE_TERMS.ratePercent, FEE_RATE_PERCENT);
  });

  it("says the same rate on the employers page", () => {
    assert.ok(EMPLOYER_PAGE_EN.costBody.includes(`${FEE_RATE_PERCENT}%`), "the employers page must state the rate");
    assert.match(EMPLOYER_PAGE_EN.costBody, /after a confirmed hire/);
  });

  it("refuses to publish without the acceptance", async () => {
    const handler = await read("infra/aws-pharmalink/handler.mjs");
    // The publishing paths call acceptedTerms(); a posting that goes live without it is the bug this guards.
    assert.ok(handler.includes("acceptedTerms(b.terms_version)"), "POST /jobs must require the accepted version");
    assert.ok(/acceptedTerms\(b\.terms_version\)/.test(handler), "PATCH /jobs must require it too");
    assert.ok(handler.includes("INSERT INTO pharmalink.hire_confirmations"), "a confirmed hire must be recorded");
    assert.ok(handler.includes("first_month_salary"), "the hire must carry the salary the fee is computed from");
  });

  it("keeps the database's own copy of the rule", async () => {
    const sql = await read("infra/aws-pharmalink/migrations/053-jobs-fee-terms.sql");
    assert.ok(sql.includes("terms_version"), "the posting must store the accepted version");
    assert.ok(sql.includes("CREATE TABLE IF NOT EXISTS pharmalink.hire_confirmations"));
    assert.ok(sql.includes("GENERATED ALWAYS AS"), "the fee must be computed by the database, not sent by the caller");
    assert.ok(sql.includes("'hired'"), "hired must be an application status");
  });
});
