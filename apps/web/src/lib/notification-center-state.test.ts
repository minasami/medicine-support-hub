import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CLOSED,
  autoOpen,
  bellTap,
  dismiss,
  isCardOpen,
  isDrawerOpen,
} from "./notification-center-state.ts";

test("automatic open on mobile shows the non-modal card, never the modal drawer", () => {
  const s = autoOpen();
  assert.equal(isDrawerOpen(s, true), false);
  assert.equal(isCardOpen(s, true), true);
});

test("first bell tap while the auto-card is open opens the sheet", () => {
  const s = bellTap(autoOpen());
  assert.deepEqual(s, { showCenter: true, centerIsAuto: false });
  assert.equal(isDrawerOpen(s, true), true);
  assert.equal(isCardOpen(s, true), false);
});

test("bell toggles otherwise", () => {
  const opened = bellTap(CLOSED);
  assert.deepEqual(opened, { showCenter: true, centerIsAuto: false });
  assert.deepEqual(bellTap(opened), CLOSED);
});

test("dismiss closes everything", () => {
  const s = dismiss();
  assert.equal(isDrawerOpen(s, true), false);
  assert.equal(isCardOpen(s, true), false);
  assert.equal(isCardOpen(s, false), false);
});

test("desktop always uses the card", () => {
  assert.equal(isCardOpen(autoOpen(), false), true);
  assert.equal(isCardOpen(bellTap(CLOSED), false), true);
  assert.equal(isDrawerOpen(bellTap(CLOSED), false), false);
});
