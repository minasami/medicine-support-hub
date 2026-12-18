import assert from "node:assert/strict";
import { test } from "node:test";
import { isSiteHost } from "./app-link-hosts.ts";

test("both site hosts and their subdomains are app-link hosts", () => {
  for (const host of [
    "medshub.tech",
    "www.medshub.tech",
    "auth.medshub.tech",
    "maran.medshub.tech",
    "medicinesupport.app",
    "www.medicinesupport.app",
    "maran.medicinesupport.app",
    "app.medicinesupport.local",
    "localhost",
  ]) assert.equal(isSiteHost(host), true, host);
});

test("lookalike hosts are not app-link hosts", () => {
  for (const host of [
    "evil.example",
    "medshub.tech.evil.example",
    "evilmedshub.tech",
    "notmedshub.tech",
    "medicinesupport.app.evil.example",
    "",
  ]) assert.equal(isSiteHost(host), false, host);
});
