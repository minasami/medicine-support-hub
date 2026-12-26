import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { EMERGENCY_RULES, SPA_CATCH_ALL, mergeRewrites } from "../amplify/merge-rewrites.mjs";

describe("Amplify emergency route rewrites", () => {
  it("inserts slash and no-slash emergency routes before the SPA catch-all", () => {
    const existing = { source: "/jobs/employers/", target: "/jobs/employers/index.html", status: "200" };
    const catchAll = { source: "</^[^.]+$/>", target: "/index.html", status: "200" };
    const { rules, changed } = mergeRewrites([existing, catchAll]);

    assert.equal(changed, true);
    assert.deepEqual(rules[0], existing);
    assert.deepEqual(
      rules.filter((rule) => rule.source.startsWith("/emergency") || rule.source.startsWith("/poisoning")),
      EMERGENCY_RULES,
    );
    assert.ok(
      rules.findIndex((rule) => rule.source === "/emergency") <
        rules.findIndex((rule) => rule.source === catchAll.source),
    );
    assert.ok(
      rules.findIndex((rule) => rule.source === "/emergency/") <
        rules.findIndex((rule) => rule.source === catchAll.source),
    );
  });

  it("serves /poisoning its own document, not the site shell", () => {
    const catchAll = { source: "</^[^.]+$/>", target: "/index.html", status: "200" };
    const { rules } = mergeRewrites([catchAll]);
    const poisoning = rules.find((rule) => rule.source === "/poisoning");
    assert.deepEqual(poisoning, { source: "/poisoning", target: "/poisoning/index.html", status: "200" });
    assert.ok(rules.indexOf(poisoning) < rules.findIndex((rule) => rule.source === catchAll.source));
  });

  it("is idempotent and preserves unrelated current rules", () => {
    const existing = [
      { source: "/jobs/employers/", target: "/jobs/employers/index.html", status: "200" },
      { source: "/private", target: "/index.html", status: "200" },
      { source: "</^[^.]+$/>", target: "/index.html", status: "200" },
    ];
    const first = mergeRewrites(existing);
    const second = mergeRewrites(first.rules);
    assert.equal(first.changed, true);
    assert.equal(second.changed, false);
    assert.deepEqual(second.rules, first.rules);
    assert.ok(second.rules.some((rule) => rule.source === "/private"));
  });

  it("never writes a set without the SPA catch-all", () => {
    // 26 Dec: the read asked for a field the Amplify app does not have, came back null, and the
    // merge wrote the static-route rules alone. Every route without a file of its own then answered
    // 404 with an empty body. The catch-all is part of the invariant, not of the input.
    const fromNothing = mergeRewrites(null);
    assert.equal(fromNothing.changed, true);
    assert.equal(fromNothing.rules.at(-1).source, SPA_CATCH_ALL.source);

    const withoutCatchAll = mergeRewrites([
      { source: "/private", target: "/index.html", status: "200" },
    ]);
    assert.equal(withoutCatchAll.rules.at(-1).source, SPA_CATCH_ALL.source);
    assert.ok(withoutCatchAll.rules.some((rule) => rule.source === "/private"));

    assert.equal(mergeRewrites(withoutCatchAll.rules).changed, false);
  });
});
