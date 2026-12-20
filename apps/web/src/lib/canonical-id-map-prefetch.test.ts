import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

function read(rel: string): string {
  return readFileSync(path.join(root, rel), "utf8");
}

// The canonical ID map is ~5.2 MB decoded / ~1.48 MB brotli. It used to be
// prefetched from the global layout, so every route paid for it whether or not
// it rendered a product link. These guards keep it off pages that never need it.
test("layout does not prefetch the canonical ID map for every route", () => {
  const src = read("apps/web/src/components/layout.tsx");
  assert.doesNotMatch(src, /prefetchCanonicalIdMap/);
  assert.doesNotMatch(src, /useCanonicalIdMapPrefetch/);
});

const COMPONENTS_THAT_RENDER_PRODUCT_LINKS = [
  "apps/web/src/components/global-medicine-search.tsx",
  "apps/web/src/components/encyclopedia-catalog-card.tsx",
  "apps/web/src/components/product-action-card.tsx",
  "apps/web/src/components/medicine-observed-companions-panel.tsx",
  "apps/web/src/components/company-portfolio-filter-cta.tsx",
  "apps/web/src/pages/medicine-detail-page.tsx",
  "apps/web/src/pages/medicines-encyclopedia.tsx",
  "apps/web/src/pages/medicine-world-search.tsx",
  "apps/web/src/pages/entity-detail.tsx",
  "apps/web/src/pages/eva-pharma-company.tsx",
  "apps/web/src/pages/admin-catalog-quality.tsx",
];

for (const rel of COMPONENTS_THAT_RENDER_PRODUCT_LINKS) {
  test(`${path.basename(rel)} loads the canonical ID map before it builds product links`, () => {
    const src = read(rel);
    assert.match(src, /useCanonicalIdMapPrefetch/);
    assert.match(src, /import \{ useCanonicalIdMapPrefetch \} from "@\/lib\/use-canonical-id-map-prefetch"/);
    // the hook must be called, not just imported
    assert.match(src, /\n\s*useCanonicalIdMapPrefetch\(/);
  });
}

// The header search renders inside the layout on every route, so a mount-time
// prefetch there would put the map straight back on every page. It has to wait
// until the person reaches for the field.
test("the header search prefetches only after the field is touched", () => {
  const src = read("apps/web/src/components/global-medicine-search.tsx");
  assert.doesNotMatch(src, /useCanonicalIdMapPrefetch\(\)/);
  assert.match(src, /useCanonicalIdMapPrefetch\(interacted \|\| query\.trim\(\)\.length > 0\)/);
});

test("the prefetch hook loads the map once per mount through the shared loader", () => {
  const src = read("apps/web/src/lib/use-canonical-id-map-prefetch.ts");
  assert.match(src, /import \{ prefetchCanonicalIdMap \} from "\.\/canonical-id-map"/);
  assert.match(src, /useEffect\(\(\) => \{\s*if \(!enabled\) return;\s*prefetchCanonicalIdMap\(\);\s*\}, \[enabled\]\)/);
});
