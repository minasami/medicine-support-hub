/**
 * The static employers page must say what the app says.
 *
 * /jobs/employers is served as a file (apps/web/public/jobs/employers/index.html) to anything that does not run
 * JavaScript: crawlers, and the preview a chat app builds when someone shares the link. The file is written by
 * `pnpm run generate:seo` from apps/web/src/lib/jobs/employer-page-content.ts, but nothing in the deploy pipeline
 * regenerates it, so a copy change that is not followed by a regenerated file ships the old words. That is how the
 * page came to promise "no invoice" while the app promised 15% after a confirmed hire.
 *
 * This test fails when the two disagree, which is the signal to run `pnpm run generate:seo` and commit the file.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { EMPLOYER_PAGE_EN } from "../../apps/web/src/lib/jobs/employer-page-content.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const artifactPath = path.join(root, "apps/web/public/jobs/employers/index.html");

const escape = (value) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

describe("static employers page matches the app copy", () => {
  it("carries every line the app renders", async () => {
    const html = await readFile(artifactPath, "utf8");
    const copy = EMPLOYER_PAGE_EN;
    const lines = [
      copy.title,
      copy.description,
      copy.badge,
      copy.h1,
      copy.intro,
      copy.costHeading,
      copy.costBody,
      copy.getHeading,
      ...copy.getBullets,
      copy.sampleHeading,
      copy.sampleTitle,
      copy.sampleLines[0],
      copy.sampleNote,
      copy.ctaHeading,
      copy.ctaBody,
      copy.ctaLabel,
      copy.boardLinkLabel,
    ];
    for (const line of lines) {
      assert.ok(
        html.includes(escape(line)),
        `the static page is missing a line the app shows: ${line}\nRun: pnpm run generate:seo`,
      );
    }
  });

  it("states the fee the employer pays, in the same words", async () => {
    const html = await readFile(artifactPath, "utf8");
    assert.match(EMPLOYER_PAGE_EN.costBody, /15%/);
    assert.match(EMPLOYER_PAGE_EN.costBody, /after a confirmed hire/);
    assert.ok(html.includes(escape(EMPLOYER_PAGE_EN.costBody)));
  });

  it("promises no invoice-free posting, in either language", async () => {
    const html = await readFile(artifactPath, "utf8");
    // The promise this page used to make. It contradicts the 15% model and must never come back by accident.
    for (const stale of ["no invoice", "no card, no trial", "there is no invoice"]) {
      assert.ok(!html.toLowerCase().includes(stale), `the static page still says "${stale}"`);
    }
  });
});
