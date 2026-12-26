/**
 * The offline copy: what the service worker says about a page, and what the screen does with it.
 *
 * The failure this guards is the one that would matter most on this screen — a stored page shown
 * as if it were live. These tests pin the reading of the worker's tags and the formatting of the
 * date the copy was saved.
 *
 * Run: node --experimental-strip-types --test apps/web/src/lib/emergency/offline-copy.test.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import { PAGE_COPY } from "./content.ts";
import {
  OFFLINE_CACHED_AT_META,
  OFFLINE_COPY_META,
  formatCachedAt,
  readOfflineCopy,
} from "./offline-copy.ts";

/** A document with the head tags the service worker adds, and nothing else. */
function documentWith(meta: Record<string, string>): Document {
  const tags = Object.entries(meta)
    .map(([name, content]) => ({ name, content }))
    .map((tag) => ({ getAttribute: (attribute: string) => tag[attribute as "name" | "content"] ?? null }));
  return {
    querySelector: (selector: string) => {
      const match = /meta\[name="([^"]+)"\]/.exec(selector);
      if (!match) return null;
      return tags.find((tag) => tag.getAttribute("name") === match[1]) || null;
    },
  } as unknown as Document;
}

test("a page the worker did not cache is not marked as an offline copy", () => {
  assert.deepEqual(readOfflineCopy(documentWith({})), { fromCache: false, cachedAt: null });
});

test("a page served from the cache carries both the flag and the time it was saved", () => {
  const cachedAt = "2026-12-26T17:41:03.120Z";
  assert.deepEqual(
    readOfflineCopy(documentWith({ [OFFLINE_COPY_META]: "1", [OFFLINE_CACHED_AT_META]: cachedAt })),
    { fromCache: true, cachedAt },
  );
});

test("the flag alone still counts as a stored copy, with an unknown save time", () => {
  assert.deepEqual(readOfflineCopy(documentWith({ [OFFLINE_COPY_META]: "1" })), {
    fromCache: true,
    cachedAt: null,
  });
});

test("a save time that is not a date is dropped rather than shown", () => {
  assert.deepEqual(
    readOfflineCopy(documentWith({ [OFFLINE_COPY_META]: "1", [OFFLINE_CACHED_AT_META]: "not a date" })),
    { fromCache: true, cachedAt: null },
  );
});

test("the saved date is written in both languages, and never invented", () => {
  const cachedAt = "2026-12-26T17:41:03.120Z";
  const en = formatCachedAt(cachedAt, "en");
  const ar = formatCachedAt(cachedAt, "ar");
  assert.ok(en && en.length > 4, `expected a date, got ${en}`);
  assert.ok(ar && ar.length > 4, `expected a date, got ${ar}`);
  assert.equal(formatCachedAt(null, "en"), null);
  assert.equal(formatCachedAt("not a date", "ar"), null);
});

test("the screen has the words it needs in both languages", () => {
  for (const key of [
    "offlineSavedAr",
    "offlineSavedEn",
    "offlineCheckedAr",
    "offlineCheckedEn",
    "offlineMayHaveChangedAr",
    "offlineMayHaveChangedEn",
    "offlineBackOnlineAr",
    "offlineBackOnlineEn",
    "offlineReloadAr",
    "offlineReloadEn",
    "offlineFirstVisitAr",
    "offlineFirstVisitEn",
  ] as const) {
    assert.ok(PAGE_COPY[key] && PAGE_COPY[key].trim().length >= 4, `${key} is missing`);
  }
  // The first-visit limit must be stated, not implied: someone who has never opened the page has
  // no copy, and the page has to say so.
  assert.match(PAGE_COPY.offlineFirstVisitEn, /never opened/i);
  assert.match(PAGE_COPY.offlineFirstVisitEn, /connection/i);
});
