import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applySeoShell, SITE_ORIGIN } from "./seo-prerender.mjs";
import {
  EMERGENCY_HUB_DESCRIPTION_AR,
  EMERGENCY_HUB_PATH,
  EMERGENCY_HUB_TITLE_AR,
  GOVERNORATE_PAGES,
  arabicDate,
  emergencyHubJsonLd,
  emergencyMachineData,
  governorateLinks,
  governorateNote,
  neighbouringGovernorates,
  poisonHotlinesForGovernorate,
} from "../apps/web/src/lib/emergency/governorate-pages.ts";
import { DIRECTORY_CHECKED_ON, hostOf, telHref } from "../apps/web/src/lib/emergency/directory.ts";
import { stripAnalyticsScripts } from "../apps/web/src/lib/analytics-consent.ts";
import { CENTRES_WITHOUT_NUMBER } from "../apps/web/src/lib/emergency/directory.ts";
import { EMERGENCY_DISCLAIMER, PAGE_COPY } from "../apps/web/src/lib/emergency/content.ts";
import { GOVERNORATE_BY_ID } from "../apps/web/src/lib/emergency/governorates.ts";

/**
 * Prerender the emergency directory: the hub and one page per governorate.
 *
 * Why this script exists in this shape: the head tags alone are not enough for this page. An
 * assistant that fetches the URL does not run the bundle, and a crawler that does run it still
 * arrives to a React tree it has to execute. So each shell also carries the page's actual content
 * as plain HTML inside #root — heading, numbers as tel: links, the source of every number, the
 * date it was checked, and links to the other governorates. React replaces that block the moment
 * it mounts, so the visitor sees the app, and everyone else still reads the numbers.
 *
 * Nothing here is clinical: the block lists numbers, sources and the 123 instruction.
 */

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputDirectory = path.join(repositoryRoot, "apps/web/dist/public");
const configuredSiteUrl = process.env.VITE_PUBLIC_SITE_URL?.trim() || "https://medshub.tech";
const publicUrl = new URL(configuredSiteUrl);
if (
  publicUrl.protocol !== "https:" ||
  publicUrl.username ||
  publicUrl.password ||
  publicUrl.search ||
  publicUrl.hash ||
  publicUrl.pathname.replace(/\/+$/, "")
) {
  throw new Error("VITE_PUBLIC_SITE_URL must be a clean HTTPS origin.");
}

const escapeHtml = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const STYLE = {
  section:
    "max-width:46rem;margin:0 auto;padding:1rem 1.1rem 1.5rem;font-family:system-ui,-apple-system,'Segoe UI',Tahoma,sans-serif;color:#111827;background:#ffffff;line-height:1.75;text-align:right",
  h1: "font-size:1.45rem;line-height:1.4;margin:0 0 .6rem",
  h2: "font-size:1.05rem;margin:1.1rem 0 .4rem",
  p: "margin:0 0 .6rem;font-size:.95rem",
  small: "margin:.2rem 0;font-size:.8rem;color:#4b5563",
  call: "display:block;margin:0 0 .8rem;padding:.75rem .9rem;border-radius:.5rem;background:#b91c1c;color:#fff;text-decoration:none;font-weight:700;font-size:1.1rem",
  list: "list-style:none;margin:0;padding:0",
  item: "margin:0 0 .7rem;padding:.6rem .75rem;border:1px solid #e5e7eb;border-radius:.5rem",
  link: "color:#0369a1",
  chip: "display:inline-block;margin:0 0 .35rem .45rem;padding:.2rem .55rem;border:1px solid #e5e7eb;border-radius:.4rem;color:#0369a1;text-decoration:none;font-size:.95rem",
};

function numberItem(entry) {
  // dir="ltr" is not cosmetic: inside the RTL section a bare "02 2364 7545" is reordered to
  // "7545 2364 02", and the reader dials what they see. The href keeps the real number.
  const dial = entry.dial ? `<a href="${escapeHtml(telHref(entry.dial))}" dir="ltr" style="${STYLE.call}">${escapeHtml(
    entry.display || entry.dial,
  )}</a>` : "";
  const place = entry.placeAr ? `<div style="${STYLE.small}">${escapeHtml(entry.placeAr)}</div>` : "";
  const also = entry.alsoPublished?.length
    ? `<div style="${STYLE.small}" dir="ltr">${entry.alsoPublished
        .map(
          (number) =>
            `<a href="${escapeHtml(telHref(number))}" style="color:inherit;text-decoration:none">${escapeHtml(
              number,
            )}</a>`,
        )
        .join(" · ")}</div>`
    : "";
  const source = entry.evidenceUrl
    ? `<div style="${STYLE.small}">الرقم مأخوذ من صفحة الجهة: <a href="${escapeHtml(
        entry.evidenceUrl,
      )}" style="${STYLE.link}" dir="ltr">${escapeHtml(hostOf(entry.evidenceUrl))}</a> · آخر تحقق <time datetime="${escapeHtml(
        entry.verifiedOn,
      )}">${escapeHtml(arabicDate(entry.verifiedOn))}</time></div>`
    : "";
  return `<li style="${STYLE.item}"><div style="font-weight:700">${escapeHtml(entry.orgAr)}</div>${place}${dial}${also}${source}</li>`;
}

function emergencyCopyHtml(text) {
  return text
    .split(/(123)/g)
    .map((part) =>
      part === "123"
        ? '<a href="tel:123" style="color:inherit;font-weight:700;text-decoration:underline;text-decoration-style:dotted">123</a>'
        : escapeHtml(part),
    )
    .join("");
}

function staticGovernorateBlock(governorateId) {
  const governorate = GOVERNORATE_BY_ID.get(governorateId);
  if (!governorate) throw new Error(`Unknown governorate: ${governorateId}`);
  const note = governorateNote(governorateId);
  const numbers = poisonHotlinesForGovernorate(governorateId);
  const centres = CENTRES_WITHOUT_NUMBER.filter((entry) => entry.governorateId === governorateId);
  const neighbours = neighbouringGovernorates(governorateId);
  const all = governorateLinks();

  const centreList = centres.length
    ? `<h2 style="${STYLE.h2}">مراكز لها صفحة رسمية بلا رقم منشور</h2>${centres
        .map(
          (centre) =>
            `<p style="${STYLE.p}"><a href="${escapeHtml(centre.url)}" style="${STYLE.link}">${escapeHtml(
              centre.orgAr,
            )}</a></p>`,
        )
        .join("")}<p style="${STYLE.small}">${emergencyCopyHtml(PAGE_COPY.noNumberNoteAr)}</p>`
    : "";

  return `<section id="msh-emergency-static" dir="rtl" lang="ar" style="${STYLE.section}">
<h1 style="${STYLE.h1}">أرقام السموم والطوارئ في ${escapeHtml(governorate.ar)}</h1>
<p style="${STYLE.p}">${emergencyCopyHtml(note.ar)}</p>
<a href="tel:123" style="${STYLE.call}">الإسعاف: <bdi>123</bdi> — يعمل في كل محافظات مصر، ومنها ${escapeHtml(governorate.ar)}</a>
<p style="${STYLE.p}">${emergencyCopyHtml(EMERGENCY_DISCLAIMER.ar)}</p>
<h2 style="${STYLE.h2}">الأرقام المنشورة التي تصل من ${escapeHtml(governorate.ar)}</h2>
<ul style="${STYLE.list}">${numbers.map(numberItem).join("")}</ul>
${centreList}
<p style="${STYLE.small}">كل رقم هنا قرأناه على صفحة الجهة نفسها، وآخر تحقق في ${escapeHtml(
    arabicDate(DIRECTORY_CHECKED_ON),
  )} (<time datetime="${escapeHtml(DIRECTORY_CHECKED_ON)}">${escapeHtml(DIRECTORY_CHECKED_ON)}</time>). إذا تغيّر رقم، فصفحة الجهة هي المرجع.</p>
<h2 style="${STYLE.h2}">محافظات قريبة</h2>
<p style="${STYLE.p}">${neighbours
    .map(
      (neighbour) =>
        `<a href="${EMERGENCY_HUB_PATH}/${neighbour.id}" style="${STYLE.chip}">${escapeHtml(neighbour.ar)}</a>`,
    )
    .join("")}</p>
<h2 style="${STYLE.h2}">كل المحافظات</h2>
<p style="${STYLE.p}">${all
    .map((item) => `<a href="${item.path}" style="${STYLE.chip}">${escapeHtml(item.ar)}</a>`)
    .join("")}</p>
<p style="${STYLE.small}"><a href="${EMERGENCY_HUB_PATH}" style="${STYLE.link}">كل الأرقام والمصادر الرسمية للطوارئ والتسمم</a></p>
</section>`;
}

function staticHubBlock() {
  const all = governorateLinks();
  return `<section id="msh-emergency-static" dir="rtl" lang="ar" style="${STYLE.section}">
<h1 style="${STYLE.h1}">الطوارئ والتسمم — أرقام رسمية ومصادر</h1>
<a href="tel:123" style="${STYLE.call}">الإسعاف: <bdi>123</bdi> — في كل محافظات مصر</a>
<p style="${STYLE.p}">أرقام رسمية ومصادر موثوقة. كل رقم هنا مأخوذ من صفحة الجهة نفسها، ومعه تاريخ آخر تحقق. هذه الصفحة أرقام ومصادر وليست نصيحة طبية عن حالتك.</p>
<h2 style="${STYLE.h2}">مراكز السموم حسب المحافظة</h2>
<p style="${STYLE.p}">${all
    .map((item) => `<a href="${item.path}" style="${STYLE.chip}">${escapeHtml(item.ar)}</a>`)
    .join("")}</p>
<h2 style="${STYLE.h2}">أرقام مراكز السموم</h2>
<ul style="${STYLE.list}">${poisonHotlinesForGovernorate("cairo").map(numberItem).join("")}</ul>
<p style="${STYLE.small}">آخر تحقق: <time datetime="${escapeHtml(DIRECTORY_CHECKED_ON)}">${escapeHtml(
    arabicDate(DIRECTORY_CHECKED_ON),
  )}</time>. الروابط تفتح مواقع الجهات نفسها.</p>
</section>`;
}

/**
 * Put the plain-HTML content in a container of its own, next to #root and not inside it.
 *
 * Inside the root, React would replace it on mount, and a crash (a failed chunk load after a deploy
 * replaced the chunks an old document asks for) would leave the reader with a crash screen and no
 * numbers. Outside the root the copy survives; the emergency screen removes it once it has rendered
 * (src/lib/emergency/prerendered-fallback.ts).
 */
/**
 * The document these pages are, on their own.
 *
 * The app's shell is deliberately not used here. It pulls the module bundle, the app's service
 * worker and the app's first-party calls (appwrite, /config), and on this page none of that buys
 * anything: the numbers, their sources and the checked dates are already in the document. On a 2G
 * phone in Aswan every chunk is time before the number a person needs now. So the document carries
 * its own styles inline, no bundle, and one link back into the app for anyone who wants the rest.
 */
/**
 * The one script these documents carry: it registers the emergency worker and keeps a copy of this
 * document on the device. Its sha256 is what lets the Content-Security-Policy below allow this
 * script and nothing else - no inline code from anywhere, no third-party script at all.
 */
const PAGE_SCRIPT = "\n      // The only script on this page. It registers the emergency pages' own small worker, which caches\n      // these documents and nothing else, so the number is still there when the signal is not - and it\n      // asks the network first, so a corrected number reaches the reader on the next visit.\n      // It also nudges any worker already installed (including the app's) to check for a new build, so\n      // an old copy of this document cannot sit on the phone forever. With no worker support, or if\n      // registration fails, the page is still complete: the numbers are in the document.\n      if (\"serviceWorker\" in navigator) {\n        navigator.serviceWorker.register(\"/emergency-sw.js\", { scope: \"/emergency\" }).catch(function () {});\n        navigator.serviceWorker.register(\"/emergency-sw.js\", { scope: \"/poisoning\" }).catch(function () {});\n        navigator.serviceWorker.getRegistration().then(function (r) { if (r) r.update(); }).catch(function () {});\n      }\n      // Ask the worker to keep this document. The page itself may not fetch anything - connect-src\n      // is 'none' - and it does not need to: the worker fetches on its own side, where this policy\n      // does not apply, and stores the copy. Without this the first visit would store nothing, and\n      // the second visit - the one with no signal - would find nothing.\n      if (\"serviceWorker\" in navigator) {\n        navigator.serviceWorker.ready.then(function (reg) {\n          if (reg.active) reg.active.postMessage({ type: \"cache-current\", url: location.href });\n        }).catch(function () {});\n      }\n";

const PAGE_SCRIPT_HASH = "sha256-" + createHash("sha256").update(PAGE_SCRIPT, "utf8").digest("base64");

/**
 * Nothing on this page has any business talking to anyone. default-src 'none' plus connect-src
 * 'none' means no beacon, no font, no analytics, no fetch of any kind; the worker and its script
 * are 'self', and the one inline script is allowed by its hash. frame-ancestors is ignored in a
 * meta tag, and is here so the same policy can be sent as a header without a second copy.
 */
const CSP_META =
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; ` +
  `script-src 'self' '${PAGE_SCRIPT_HASH}'; ` +
  `style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; ` +
  `form-action 'none'; base-uri 'none'; frame-ancestors 'none'">`;

const SHELL_TEMPLATE = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <meta name="theme-color" content="#b91c1c" />
    <!--MSH_CSP_META-->
    <title>MedS Hub</title>
    <style>
      html, body { margin: 0; padding: 0; background: #ffffff; }
      body { -webkit-text-size-adjust: 100%; }
      .msh-app-link { max-width: 46rem; margin: 0 auto; padding: 0.9rem 1.1rem 2.5rem;
        font-family: system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif; text-align: right;
        font-size: 0.95rem; color: #4b5563; }
      .msh-app-link a { color: #0369a1; }
    </style>
  </head>
  <body>
    <!--MSH_STATIC_BLOCK-->
    <div class="msh-app-link">
      <a href="/">بقية منصة MedS Hub</a> — الأدوية والشركات والوظائف
    </div>
    <script><!--MSH_PAGE_SCRIPT--></script>
  </body>
</html>`;

function injectStaticContent(html, block) {
  const marker = "<!--MSH_STATIC_BLOCK-->";
  if (!html.includes(marker)) throw new Error("the shell template has no block placeholder.");
  return html.replace(marker, () => block);
}

const templateHtml = SHELL_TEMPLATE;

// The same policy is sent as a header (infra/aws-phase1/amplify-custom-headers.yml), where the hash
// is written by hand. If the two ever drift, the header would block the one script these pages have
// and the offline copy would stop working - so the build stops instead of shipping that.
const headersYaml = await readFile(
  path.join(repositoryRoot, "infra/aws-phase1/amplify-custom-headers.yml"),
  "utf8",
);
if (!headersYaml.includes(PAGE_SCRIPT_HASH)) {
  throw new Error(
    `infra/aws-phase1/amplify-custom-headers.yml does not carry ${PAGE_SCRIPT_HASH}; update the Content-Security-Policy header there.`,
  );
}

async function writeShell(relativePath, seo, block, options = {}) {
  // No analytics on these pages at all: the document must not carry the Google Tag Manager snippet,
  // not merely decline to call it. See ANALYTICS_FREE_ROUTES in src/lib/analytics-consent.ts.
  let html = stripAnalyticsScripts(applySeoShell(templateHtml, seo));
  // The policy and the script it authorises, filled in from the constants above so the hash can
  // never drift from the script it describes.
  html = html.replace("<!--MSH_CSP_META-->", () => CSP_META);
  html = html.replace("<!--MSH_PAGE_SCRIPT-->", () => PAGE_SCRIPT);
  html = injectStaticContent(html, block);
  if (options.lang) {
    html = html.replace(/<html\b([^>]*)>/i, (_match, attrs) =>
      `<html lang="${options.lang}"${String(attrs || "").replace(/\slang=(["'])[\s\S]*?\1/i, "")}>`,
    );
  }
  if (publicUrl.origin !== SITE_ORIGIN) {
    html = html.replaceAll(SITE_ORIGIN, publicUrl.origin);
  }
  const outputPath = path.join(outputDirectory, ...relativePath.split("/").filter(Boolean), "index.html");
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, html, "utf8");
  return outputPath;
}

const written = [];

// The hub is the page people reach by typing the question in Arabic ("أرقام الطوارئ", "رقم مركز
// السموم"), so it carries an Arabic title, description and structured data over its Arabic body,
// and declares Arabic as the document's language. Its English name lives in the structured data.
written.push(
  await writeShell(
    "emergency",
    {
      path: EMERGENCY_HUB_PATH,
      title: EMERGENCY_HUB_TITLE_AR,
      description: EMERGENCY_HUB_DESCRIPTION_AR,
      robots: "index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1",
      canonicalPath: EMERGENCY_HUB_PATH,
      locale: "ar_EG",
      jsonLd: emergencyHubJsonLd(),
    },
    staticHubBlock(),
    { lang: "ar" },
  ),
);

// /poisoning is an alias of the hub in the router. It gets its own document for the same reason the
// hub has one: a visitor who opens it with no JavaScript still sees the numbers - and, like every
// emergency page, it carries no analytics snippet at all.
written.push(
  await writeShell(
    "poisoning",
    {
      path: "/poisoning",
      title: EMERGENCY_HUB_TITLE_AR,
      description: EMERGENCY_HUB_DESCRIPTION_AR,
      type: "website",
      robots: "noindex,follow",
      canonicalPath: EMERGENCY_HUB_PATH,
      locale: "ar_EG",
      jsonLd: null,
    },
    staticHubBlock(),
    { lang: "ar" },
  ),
);

for (const page of GOVERNORATE_PAGES) {
  written.push(
    await writeShell(
      page.path,
      {
        path: page.path,
        title: page.titleAr,
        description: page.descriptionAr,
        type: "article",
        robots: "index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1",
        canonicalPath: page.path,
        locale: "ar_EG",
        jsonLd: page.jsonLd,
      },
      staticGovernorateBlock(page.governorateId),
      { lang: "ar" },
    ),
  );
}

// The same directory as data, for an assistant or a developer who would rather read JSON than HTML.
const machineData = emergencyMachineData();
const machinePath = path.join(outputDirectory, "data", "emergency", "poison-centres.v1.json");
await mkdir(path.dirname(machinePath), { recursive: true });
await writeFile(machinePath, `${JSON.stringify(machineData, null, 2)}\n`, "utf8");

// A sitemap of its own, so the governorate pages are submitted as one group and can be resubmitted
// when a number is re-checked without touching the rest of the site.
const sitemapUrls = [EMERGENCY_HUB_PATH, ...GOVERNORATE_PAGES.map((page) => page.path)];
const sitemapPath = path.join(outputDirectory, "sitemaps", "emergency.xml");
await mkdir(path.dirname(sitemapPath), { recursive: true });
await writeFile(
  sitemapPath,
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...sitemapUrls.map(
      (routePath) =>
        `  <url><loc>${escapeHtml(`${publicUrl.origin}${routePath}`)}</loc><lastmod>${DIRECTORY_CHECKED_ON}</lastmod></url>`,
    ),
    "</urlset>",
    "",
  ].join("\n"),
  "utf8",
);

console.log(
  `Prerendered ${written.length} emergency page(s) under ${path.relative(repositoryRoot, path.join(outputDirectory, "emergency"))}, plus ${path.relative(
    repositoryRoot,
    machinePath,
  )} and ${path.relative(repositoryRoot, sitemapPath)}.`,
);
