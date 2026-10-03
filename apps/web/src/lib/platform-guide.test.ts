import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PLATFORM_GUIDES, readGuideProgress } from "./platform-guide.ts";

test("invalid or obsolete progress cannot crash or navigate the guide", () => {
  for (const raw of [
    null,
    "{",
    "[]",
    "null",
    JSON.stringify({ version: 2, guideId: "medicine", step: 0 }),
    JSON.stringify({ version: 1, guideId: "https://example.com", step: 0 }),
    JSON.stringify({ version: 1, guideId: "medicine", step: -1 }),
    JSON.stringify({ version: 1, guideId: "medicine", step: 0.5 }),
    JSON.stringify({ version: 1, guideId: "medicine", step: 999 }),
  ])
    assert.equal(readGuideProgress(raw), null);
});

test("valid progress resumes including a minimized or completed guide", () => {
  for (const guide of PLATFORM_GUIDES) {
    for (const step of [0, guide.steps.length - 1, guide.steps.length]) {
      const progress = { version: 1, guideId: guide.id, step, minimized: true };
      assert.deepEqual(readGuideProgress(JSON.stringify(progress)), progress);
    }
  }
});

test("stored content cannot override guide instructions or navigation targets", () => {
  assert.deepEqual(
    readGuideProgress(
      JSON.stringify({
        version: 1,
        guideId: "medicine",
        step: 0,
        minimized: "true",
        href: "https://example.com",
        body: "bad",
      }),
    ),
    { version: 1, guideId: "medicine", step: 0, minimized: false },
  );
});

test("every guide has bilingual instructions and points to a registered route", () => {
  const routes = readFileSync(
    new URL("../app-router.tsx", import.meta.url),
    "utf8",
  );
  assert.equal(
    new Set(PLATFORM_GUIDES.map((guide) => guide.id)).size,
    PLATFORM_GUIDES.length,
  );
  for (const guide of PLATFORM_GUIDES) {
    assert.ok(guide.steps.length > 1);
    for (const step of guide.steps) {
      assert.ok(
        routes.includes(`path="${step.href}"`),
        `Missing route ${step.href}`,
      );
      for (const pair of [
        guide.title,
        guide.summary,
        step.title,
        step.body,
        step.action,
      ]) {
        assert.ok(pair[0].trim());
        assert.match(pair[1], /[\u0600-\u06ff]/);
      }
    }
  }
});
