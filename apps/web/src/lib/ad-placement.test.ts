import assert from "node:assert/strict";
import test from "node:test";
import { allowsAndroidBanner } from "./ad-placement.ts";

test("only general information pages qualify", () => {
  assert.equal(allowsAndroidBanner("/about", true), true);
  assert.equal(allowsAndroidBanner("/manifesto", true), true);
  for (const path of ["/", "/medicines", "/medicines/123", "/rx/upload", "/request",
    "/clinical-assistant", "/account", "/workspace", "/about/patient", "/new-feature"]) {
    assert.equal(allowsAndroidBanner(path, true), false, path);
  }
});
test("staff and contextual URLs never qualify", () => {
  assert.equal(allowsAndroidBanner("/about", false), false);
  assert.equal(allowsAndroidBanner("/about", true, "?patient=123"), false);
  assert.equal(allowsAndroidBanner("/manifesto", true, "", "#medical-data"), false);
});
