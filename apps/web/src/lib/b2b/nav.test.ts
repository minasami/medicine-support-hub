import assert from "node:assert/strict";
import { test } from "node:test";
import {
  B2B_REGISTER_PATH,
  publicB2bNavItem,
  replaceDeadMarketplaceHref,
  withoutDeadAdminMarketplace,
} from "./nav.ts";

test("public B2B nav item is omitted when the pilot flag is off", () => {
  assert.equal(publicB2bNavItem(false), null);
  assert.deepEqual(publicB2bNavItem(true), {
    href: B2B_REGISTER_PATH,
    labelEn: "B2B orders",
    labelAr: "طلبات التوريد",
  });
});

test("dead Marketplace links are hidden when the flag is off and retargeted when on", () => {
  const items = [
    { href: "/medicines", labelEn: "Medicines" },
    { href: "/marketplace", labelEn: "Exchange" },
    { href: "/companies", labelEn: "Companies" },
  ];
  assert.deepEqual(replaceDeadMarketplaceHref(items, false), [
    { href: "/medicines", labelEn: "Medicines" },
    { href: "/companies", labelEn: "Companies" },
  ]);
  assert.deepEqual(replaceDeadMarketplaceHref(items, true), [
    { href: "/medicines", labelEn: "Medicines" },
    { href: B2B_REGISTER_PATH, labelEn: "Exchange" },
    { href: "/companies", labelEn: "Companies" },
  ]);
  assert.deepEqual(
    replaceDeadMarketplaceHref(items, true, (item) => ({
      ...item,
      href: B2B_REGISTER_PATH,
      labelEn: "B2B orders",
    })),
    [
      { href: "/medicines", labelEn: "Medicines" },
      { href: B2B_REGISTER_PATH, labelEn: "B2B orders" },
      { href: "/companies", labelEn: "Companies" },
    ],
  );
});

test("legacy admin marketplace nav item is hidden; other items stay", () => {
  const items = [
    { href: "/admin/hub", label: "Command hub" },
    { href: "/admin/marketplace", label: "Marketplace" },
    { href: "/admin/b2b", label: "B2B order requests (pilot)" },
  ];
  assert.deepEqual(withoutDeadAdminMarketplace(items), [
    { href: "/admin/hub", label: "Command hub" },
    { href: "/admin/b2b", label: "B2B order requests (pilot)" },
  ]);
});
