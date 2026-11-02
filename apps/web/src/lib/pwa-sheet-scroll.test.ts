import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Regression (careers-ai mobile scroll): the notification center auto-opens ~3s after
// landing. On mobile it must not use the modal bottom sheet, which locks page scroll.
const src = readFileSync(new URL("../components/pwa-experience.tsx", import.meta.url), "utf8");

test("auto-opened notification center is flagged as automatic", () => {
  const timers = src.match(/setTimeout\(\(\) => \{\s*setCenterIsAuto\(true\);\s*setShowCenter\(true\);/g) ?? [];
  assert.equal(timers.length, 2);
  assert.doesNotMatch(src, /setTimeout\(\(\) => setShowCenter\(true\)/);
});

test("modal mobile Drawer is never opened by the automatic prompt", () => {
  assert.match(src, /<Drawer open=\{showCenter && !centerIsAuto\}/);
  assert.match(src, /showCenter && \(!useCompactSheet \|\| centerIsAuto\)/);
});
