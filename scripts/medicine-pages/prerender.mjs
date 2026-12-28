/**
 * Build-time prerender for medicine pages.
 *
 * The app is a single-page React app: /drug/<id> answers with the app shell, whose title and
 * canonical belong to the home page. This writes a real document per medicine at
 * /drug/<id>/index.html (served at the clean URL by the Cloudflare Worker), carrying the
 * same facts the app shows, the same canonical the app declares, and Product JSON-LD built
 * by the app's own builder.
 *
 * Only products listed in apps/web/public/data/medicine-pages.json get a document. That file
 * is produced by scripts/medicine-pages/select-slice.mjs and every entry in it cleared the
 * quality bar (scripts/medicine-pages/quality-bar.mjs).
 *
 * The build reads live prices from the public catalogue API and falls back to the last-known
 * values committed in that file, so a catalogue outage cannot break a deploy.
 */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fetchMedicinesByIds } from "./catalog.mjs";
import { passesQualityBar, brandToken, hasText } from "./quality-bar.mjs";
import { pageFacts } from "./page-data.mjs";

const SLICE_PATH = path.resolve("apps/web/public/data/medicine-pages.json");
const FIDELITY_PATH = path.resolve("apps/web/public/data/source-fidelity.json");
const OUTPUT_DIR = path.resolve("apps/web/public/drug");

const FORM_LABEL_AR = {
  tablet: "أقراص",
  capsule: "كبسولات",
  "syrup / suspension / drops": "شراب / معلق / نقط",
  injection: "حقن",
  "cream / ointment / gel": "كريم / مرهم / جل",
  "eye/ear drops": "قطرة",
  suppository: "لبوس",
};

const AR_MONTHS = [
  "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو",
  "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر",
];

const htmlEscape = (value) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

/** Import debris such as "(N/A)" is scrubbed for display only; the stored row is untouched. */
export function displayName(value) {
  const cleaned = String(value ?? "")
    .replace(/\((?:\s*(?:n\/a|na|new price|old|cancelled|illegal import|hospitals price)\s*)\)/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/[\s;,:/\\|\-–—_]+$/u, "")
    .replace(/\.$/, "")
    .trim();
  if (!cleaned) return "";
  const letters = cleaned.replace(/[^A-Za-z]/g, "");
  const upper = (letters.match(/[A-Z]/g) || []).length;
  const lower = (letters.match(/[a-z]/g) || []).length;
  const mostlyCaps = letters.length >= 4 && upper >= letters.length * 0.85 && lower <= letters.length * 0.15;
  if (!mostlyCaps) return cleaned;
  return cleaned
    .toLowerCase()
    .replace(/(^|[\s\-(/.])([a-z])/g, (_match, prefix, letter) => `${prefix}${letter.toUpperCase()}`)
    // Units and dosage abbreviations stay uppercase, including right after a number ("120mg").
    .replace(/(\d)(\s?)(mg|mcg|ml|gm|kg|iu|i\.u)(?![a-z])/gi, (_match, digit, space, unit) => `${digit}${space}${unit.toUpperCase()}`)
    .replace(/(^|[^a-z])(mg|mcg|ml|gm|iu|hct|xr|sr|f\.c|fct|tab|tabs|cap|caps|inj|i\.v|i\.m|s\.c|amp|vial)(?![a-z])/gi,
      (_match, prefix, word) => `${prefix}${word.toUpperCase()}`);
}

/** Display label: name, plus the strength only when the name does not already carry it. */
export function productLabel(facts) {
  const base = displayName(facts?.name_en) || facts?.name_ar || "";
  const strength = String(facts?.strength ?? "").trim();
  if (!strength) return base;
  const squash = (value) => String(value ?? "").replace(/\s+/g, "").toLowerCase();
  return squash(base).includes(squash(strength)) ? base : `${base} ${strength}`;
}

export function formatEgp(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return null;
  return Number.isInteger(number) ? `${number}` : number.toFixed(2);
}

export function formatDateAr(iso) {
  const date = new Date(String(iso ?? ""));
  if (Number.isNaN(date.getTime())) return null;
  return `${date.getUTCDate()} ${AR_MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

export function formatDateIso(iso) {
  const date = new Date(String(iso ?? ""));
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

/** Ingredient slug used by the app's /generics/<slug> route shape. */
export function ingredientSlug(ingredient) {
  return String(ingredient ?? "")
    .normalize("NFKD")
    .replace(/\p{Mark}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

/**
 * Structured data for one medicine page.
 *
 * Google requires a Product block to carry offers, review or aggregateRating, so a Product block is
 * only written when this page actually shows a price: the offer then repeats that same price for
 * this product's own page. Without a price the page is a reference page about the medicine, marked
 * up as MedicalWebPage, which needs no offer. Drug is not used: schema.org defines Drug as a
 * subtype of Product, so it would inherit the same requirement. Nothing here is invented - no
 * reviews, no ratings, no availability the catalogue does not record.
 */
function productJsonLd(page, canonical) {
  const name = page.name_en || page.name_ar;
  const alternates = [page.name_ar, page.ingredient].filter(
    (value) => hasText(value) && value !== name,
  );
  const price = formatEgp(page.price_egp);

  if (price) {
    const jsonLd = {
      "@context": "https://schema.org",
      "@type": "Product",
      name,
      url: canonical,
      offers: {
        "@type": "Offer",
        price,
        priceCurrency: "EGP",
        url: canonical,
      },
    };
    if (alternates.length === 1) jsonLd.alternateName = alternates[0];
    else if (alternates.length > 1) jsonLd.alternateName = alternates;
    if (page.image_url && /^https?:\/\//i.test(page.image_url)) jsonLd.image = page.image_url;
    if (page.manufacturer) jsonLd.manufacturer = { "@type": "Organization", name: page.manufacturer };
    return jsonLd;
  }

  const about = { "@type": "MedicalEntity", name };
  if (alternates.length === 1) about.alternateName = alternates[0];
  else if (alternates.length > 1) about.alternateName = alternates;
  return {
    "@context": "https://schema.org",
    "@type": "MedicalWebPage",
    name,
    url: canonical,
    inLanguage: "ar",
    about,
  };
}

function breadcrumbJsonLd(page, canonical, origin) {
  const items = [
    { name: "MedS Hub", url: `${origin}/` },
    { name: "الأدوية", url: `${origin}/medicines/` },
  ];
  if (page.ingredient) {
    items.push({
      name: page.ingredient,
      url: `${origin}/generics/${encodeURIComponent(ingredientSlug(page.ingredient))}`,
    });
  }
  items.push({ name: page.name_en || page.name_ar, url: canonical });
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

const STYLE = `
:root{color-scheme:light}
*{box-sizing:border-box}
body{margin:0;background:#f8fafc;color:#0f172a;font:16px/1.75 -apple-system,BlinkMacSystemFont,"Segoe UI",Tahoma,Arial,sans-serif}
a{color:#0f766e}
header{border-bottom:1px solid #e2e8f0;background:#fff}
header a{display:block;max-width:44rem;margin:0 auto;padding:14px 20px;text-decoration:none;font-weight:600}
main{max-width:44rem;margin:0 auto;padding:20px 20px 48px}
nav.crumbs{font-size:13px;color:#64748b;margin:0 0 14px}
nav.crumbs a{color:#64748b}
h1{margin:0 0 4px;font-size:26px;line-height:1.35}
p.ar-name{margin:0 0 14px;font-size:19px;color:#334155}
.price{margin:0 0 4px;font-size:22px;font-weight:700;color:#0f766e}
.price small{font-size:14px;font-weight:400;color:#64748b}
h2{margin:26px 0 8px;font-size:17px}
dl{display:grid;grid-template-columns:auto 1fr;gap:6px 14px;margin:0;font-size:15px}
dt{color:#64748b}
dd{margin:0}
table{width:100%;border-collapse:collapse;font-size:15px}
th,td{text-align:right;padding:7px 6px;border-bottom:1px solid #e2e8f0}
th{color:#64748b;font-weight:500;font-size:13px}
ul.links{margin:0;padding-inline-start:18px}
ul.links li{margin:0 0 6px}
.note{margin:14px 0 0;font-size:14px;color:#64748b}
.card{margin:18px 0 0;padding:14px 16px;background:#fff;border:1px dashed #cbd5e1;border-radius:12px;font-size:14px}
.cta{display:inline-block;background:#0f766e;color:#fff;text-decoration:none;padding:10px 16px;border-radius:10px;font-weight:600;margin:16px 0 0}
footer{max-width:44rem;margin:0 auto;padding:0 20px 40px;font-size:12px;color:#94a3b8}
`;

/**
 * How the page names its source. A citation that points at the brand's page rather than this
 * pack's own entry must say so: presenting it as this row's source would be a false claim,
 * even though the page it links to is real and about the same medicine.
 */
export function sourceLine(page, sourceVerdict) {
  if (!page.source_url) return `<p class="note">المصدر: كتالوج MedS Hub.</p>`;
  const link = `<a href="${htmlEscape(page.source_url)}" rel="noopener noreferrer nofollow" target="_blank">قاعدة بيانات الأدوية المصرية</a>`;
  if (sourceVerdict === "brand") {
    return `<p class="note">المصدر: صفحة العلامة التجارية في ${link} — صفحة العلامة، مش صفحة العبوة دي بالتحديد. بيانات كتالوج MedS Hub.</p>`;
  }
  return `<p class="note">المصدر: صفحة المستحضر دي في ${link} — بيانات كتالوج MedS Hub.</p>`;
}

export function medicinePageHtml({ page, packs, siblings, sameMaker, canonical, origin, sourceVerdict = "exact" }) {
  // The name usually already carries the strength ("AUGMENTIN 375 MG 10 TABS."); only add it
  // when it is missing, so the title never reads "375 MG ... 375mg".
  const heading = productLabel(page);
  const title = `${heading} | MedS Hub`;
  const price = formatEgp(page.price_egp);
  const updatedAr = formatDateAr(page.updated_at);
  const description = [
    page.ingredient,
    page.strength,
    page.form ? FORM_LABEL_AR[page.form] ?? page.form : null,
    page.manufacturer,
    price ? `${price} جنيه` : null,
  ]
    .filter(Boolean)
    .join(" — ");

  const facts = [
    page.ingredient ? ["المادة الفعالة", page.ingredient] : null,
    page.form ? ["الشكل", FORM_LABEL_AR[page.form] ?? page.form] : null,
    page.strength ? ["التركيز", page.strength] : null,
    page.manufacturer ? ["الشركة المصنعة", page.manufacturer] : null,
    page.local_agent ? ["الوكيل / الموزع المحلي", page.local_agent] : null,
    page.drug_class ? ["التصنيف الدوائي", page.drug_class] : null,
    page.barcode ? ["الباركود", page.barcode] : null,
  ].filter(Boolean);

  const packRows = packs
    .filter((pack) => formatEgp(pack.price_egp))
    .map(
      (pack) =>
        `<tr><td>${htmlEscape(displayName(pack.name_en) || pack.name_ar)}</td><td>${htmlEscape(formatEgp(pack.price_egp))} جنيه</td></tr>`,
    )
    .join("");

  const siblingList = siblings
    .map((item) => `<li><a href="${htmlEscape(item.url)}">${htmlEscape(item.label)}</a></li>`)
    .join("");
  const makerList = sameMaker
    .map((item) => `<li><a href="${htmlEscape(item.url)}">${htmlEscape(item.label)}</a></li>`)
    .join("");

  const jsonLd = [
    productJsonLd(page, canonical),
    breadcrumbJsonLd(page, canonical, origin),
  ]
    .map((value) => `<script type="application/ld+json">${JSON.stringify(value).replaceAll("<", "\\u003c")}</script>`)
    .join("\n");

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${htmlEscape(title)}</title>
<meta name="description" content="${htmlEscape(description)}">
<link rel="canonical" href="${htmlEscape(canonical)}">
<meta name="robots" content="index,follow,max-image-preview:large,max-snippet:-1">
<meta property="og:type" content="website">
<meta property="og:title" content="${htmlEscape(title)}">
<meta property="og:description" content="${htmlEscape(description)}">
<meta property="og:url" content="${htmlEscape(canonical)}">
${jsonLd}
<style>${STYLE}</style>
</head>
<body>
<header><a href="/medicines/">MedS Hub · الأدوية</a></header>
<main>
<nav class="crumbs"><a href="/">الرئيسية</a> › <a href="/medicines/">الأدوية</a>${page.ingredient ? ` › <a href="/generics/${encodeURIComponent(ingredientSlug(page.ingredient))}">${htmlEscape(page.ingredient)}</a>` : ""}</nav>
<h1>${htmlEscape(heading)}</h1>
${page.name_ar && page.name_ar !== page.name_en ? `<p class="ar-name">${htmlEscape(displayName(page.name_ar))}</p>` : ""}
${price ? `<p class="price">${htmlEscape(price)} جنيه <small>سعر استرشادي</small></p>` : ""}
${updatedAr ? `<p class="note">آخر تحديث لبيانات المنتج: ${htmlEscape(updatedAr)}</p>` : ""}

<h2>بيانات المنتج</h2>
<dl>
${facts.map(([label, value]) => `<dt>${htmlEscape(label)}</dt><dd>${htmlEscape(value)}</dd>`).join("\n")}
</dl>

${packRows ? `<h2>العبوات والأسعار</h2>
<table>
<thead><tr><th>العبوة</th><th>السعر الاسترشادي</th></tr></thead>
<tbody>${packRows}</tbody>
</table>` : ""}

${siblingList ? `<h2>أدوية بنفس المادة الفعالة</h2>
<ul class="links">${siblingList}</ul>` : ""}

${makerList ? `<h2>من نفس الشركة</h2>
<ul class="links">${makerList}</ul>` : ""}

${page.local_agent ? `<p class="note">بيانات الشركة مكتوبة في المصدر بالترتيب: الشركة المصنعة ثم الوكيل أو الموزع المحلي.</p>` : ""}
<p class="note">الأسعار استرشادية من كتالوج MedS Hub وليست سعرًا رسميًا ملزمًا — أكّد السعر والتوافر في الصيدلية قبل الشراء.</p>
${sourceLine(page, sourceVerdict)}

<div class="card">
<p><strong>هذه الصفحة للقراءة السريعة.</strong> الصفحة التفاعلية فيها البحث والبدائل والمقارنة ومشاركة الدواء مع الصيدلي.</p>
<a class="cta" href="/drug/${encodeURIComponent(String(page.id))}?app=1">افتح الصفحة التفاعلية</a>
</div>
<p class="note"><a href="/medicines/">كل الأدوية على ميدس هب</a>${page.manufacturer ? ` · <a href="/companies">دليل الشركات</a>` : ""}</p>
</main>
<footer>MedS Hub — بيانات من كتالوج المنصة. الصفحة دي مش نصيحة طبية؛ اسأل الصيدلي أو الطبيب.</footer>
</body>
</html>
`;
}

/**
 * Render every page in the slice and return the canonical URLs for the sitemap.
 * Live catalogue rows win; a row that has gone, been hidden or no longer clears the bar is
 * dropped from the output instead of being published from stale data.
 */
export async function writeMedicinePages({ baseUrl, log = console.log } = {}) {
  const slice = JSON.parse(await readFile(SLICE_PATH, "utf8"));
  // Which citations point at the brand's page rather than this pack's own entry, and which
  // point at a different product entirely (scripts/medicine-pages/source-fidelity.mjs).
  let fidelity = { exceptions: {} };
  try {
    fidelity = JSON.parse(await readFile(FIDELITY_PATH, "utf8"));
  } catch {
    fidelity = { exceptions: {} };
  }
  // Keyed by row: one URL can be this pack's entry for one row and a different product for another.
  const verdictFor = (page) =>
    page.source_url ? fidelity.exceptions?.[String(page.id)] ?? "exact" : "none";
  const pages = Array.isArray(slice?.pages) ? slice.pages : [];
  if (!pages.length) {
    log("medicine pages: no slice file, nothing to render");
    return [];
  }
  const allIds = pages.flatMap((page) => (page.packs ?? []).map((pack) => Number(pack.id)).filter(Boolean));
  const snapshot = new Map();
  for (const page of pages) {
    for (const pack of page.packs ?? []) snapshot.set(Number(pack.id), pack);
  }

  let live = new Map();
  try {
    const rows = await fetchMedicinesByIds(allIds);
    live = new Map(rows.map((row) => [Number(row.canonical_id), row]));
    log(`medicine pages: ${live.size}/${new Set(allIds).size} rows refreshed from the catalogue`);
  } catch (error) {
    log(`medicine pages: catalogue unreachable (${error.message}); using the committed snapshot`);
  }

  const factsFor = (id) => {
    const row = live.get(Number(id));
    if (row) {
      if (!passesQualityBar(row).ok) return null;
      return pageFacts(row);
    }
    return snapshot.get(Number(id)) ?? null;
  };

  const rendered = [];
  let droppedUnrelated = 0;
  let brandCitations = 0;
  for (const entry of pages) {
    const page = factsFor(entry.id);
    if (!page) continue;
    // A citation that points at a different product is not a citation. The row loses it.
    if (verdictFor(page) === "unrelated") {
      droppedUnrelated += 1;
      continue;
    }
    const packs = (entry.packs ?? [])
      .map((pack) => factsFor(pack.id))
      .filter(Boolean);
    if (!packs.some((pack) => pack.id === page.id)) packs.unshift(page);
    rendered.push({ entry, page, packs });
  }

  // Internal links: same active ingredient, then same maker. Built from what is published.
  const byIngredient = new Map();
  const byMaker = new Map();
  for (const item of rendered) {
    const url = `${baseUrl}/drug/${item.page.id}`;
    const label = productLabel(item.page);
    if (item.page.ingredient) {
      if (!byIngredient.has(item.page.ingredient)) byIngredient.set(item.page.ingredient, []);
      byIngredient.get(item.page.ingredient).push({ url, label, id: item.page.id });
    }
    if (item.page.manufacturer) {
      if (!byMaker.has(item.page.manufacturer)) byMaker.set(item.page.manufacturer, []);
      byMaker.get(item.page.manufacturer).push({ url, label, id: item.page.id });
    }
  }

  await rm(OUTPUT_DIR, { recursive: true, force: true });
  const urls = [];
  for (const item of rendered) {
    const canonical = `${baseUrl}/drug/${item.page.id}`;
    const siblings = (byIngredient.get(item.page.ingredient) ?? [])
      .filter((other) => other.id !== item.page.id)
      .slice(0, 8);
    const siblingIds = new Set(siblings.map((other) => other.id));
    const sameMaker = (byMaker.get(item.page.manufacturer) ?? [])
      .filter((other) => other.id !== item.page.id && !siblingIds.has(other.id))
      .slice(0, 6);
    const sourceVerdict = verdictFor(item.page);
    if (sourceVerdict === "brand") brandCitations += 1;
    const html = medicinePageHtml({
      page: item.page,
      packs: item.packs,
      siblings,
      sameMaker,
      canonical,
      origin: baseUrl,
      sourceVerdict,
    });
    const directory = path.join(OUTPUT_DIR, String(item.page.id));
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, "index.html"), html, "utf8");
    urls.push(canonical);
  }
  log(
    `medicine pages: ${urls.length} rendered, ${pages.length - rendered.length} dropped (row gone, hidden or below the bar); ${droppedUnrelated} dropped for citing a different product, ${brandCitations} cite the brand page rather than this pack`,
  );
  return urls;
}
