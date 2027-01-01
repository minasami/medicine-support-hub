// The page's own search. It uses the same functions the site actions wrap, so a visitor
// and an agent see exactly the same records and the same provenance.
import { App } from "./app.js";

const form = document.querySelector("#search-form");
const input = document.querySelector("#q");
const results = document.querySelector("#results");
const provenance = document.querySelector("#provenance");
const statusLine = document.querySelector("#catalogue-status");

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function money(value) {
  return value ? `${value.toLocaleString("en-EG")} EGP` : "no price recorded";
}

function showProvenance(p) {
  provenance.hidden = false;
  provenance.replaceChildren();
  provenance.append(el("h3", "", "Where this comes from"));
  const list = el("dl");
  const rows = [
    ["Catalogue", `${p.source}, version ${p.catalogue_version.slice(0, 12)}…`],
    ["Prices taken", new Date(p.data_as_of).toISOString().slice(0, 10)],
    ["Signature", p.signature],
    ["Price basis", p.price_basis],
    ["Authority price", p.authority_price],
    ["Pack size", p.pack_size],
  ];
  for (const [label, value] of rows) {
    list.append(el("dt", "", label), el("dd", "", value));
  }
  provenance.append(list);
}

function renderSearch(answer) {
  results.replaceChildren();
  if (!answer.ok) {
    results.append(el("p", "empty", answer.reason));
    return;
  }
  const header = el("p", "count", `${answer.total_matches.toLocaleString("en-EG")} records match “${answer.query}”, showing ${answer.returned}.`);
  results.append(header);
  const list = el("ul", "cards");
  for (const r of answer.results) {
    const card = el("li", "card");
    const title = el("div", "card-title");
    title.append(el("strong", "", r.name_en || "(no English name)"));
    if (r.name_ar) {
      const arabic = el("span", "ar", r.name_ar.trim());
      arabic.lang = "ar";
      arabic.dir = "rtl";
      title.append(arabic);
    }
    card.append(title);
    const meta = el("p", "meta");
    const bits = [r.ingredient || "ingredient not recorded", r.strength, r.manufacturer].filter(Boolean);
    meta.textContent = bits.join(" · ");
    card.append(meta);
    const priceRow = el("p", "price");
    priceRow.append(el("span", "amount", money(r.price_egp)));
    priceRow.append(el("span", "basis", "indicative · pack size not recorded"));
    card.append(priceRow);
    const badges = el("p", "badges");
    badges.append(el("span", "badge", r.product_type || "type not recorded"));
    badges.append(el("span", `badge ${r.verified_dataset ? "ok" : "warn"}`, r.verified_dataset ? "verified dataset" : "not verified"));
    if (r.medcare_toll) badges.append(el("span", "badge", "MedCare toll"));
    card.append(badges);
    const link = el("a", "record-link", "Catalogue record");
    link.href = r.catalogue_link;
    link.rel = "noopener";
    card.append(link);
    list.append(card);
  }
  results.append(list);
  showProvenance(answer.provenance);
}

async function boot() {
  try {
    const data = await loadIndex();
    App.page.prepare();
    const c = data.catalogue;
    statusLine.textContent = `${c.rowCount.toLocaleString("en-EG")} records · prices taken ${new Date(c.dataAsOf).toISOString().slice(0, 10)} · catalogue ${c.version.slice(0, 12)}…`;
  } catch (error) {
    statusLine.textContent = "The catalogue could not load. The assistant below may still answer from its own copy.";
    console.error(error);
  }
}

/**
 * Fetch the agent index and report how much has arrived, so a slow first visit reads as
 * progress rather than a page that has stopped. It is about 12 MB, and the browser keeps it
 * after the first visit. The assistant's own files are smaller, so the index waits a moment
 * and asks for low priority: a sign-in coming back to this page is finished before the big
 * download takes the connection.
 */
async function loadIndex() {
  await new Promise(resolve => setTimeout(resolve, 1500));
  const response = await fetch("./catalog-index.json", { cache: "force-cache", priority: "low" });
  if (!response.ok) throw new Error(`catalog index: HTTP ${response.status}`);
  if (!response.body || typeof response.body.getReader !== "function") {
    const data = await response.json();
    App.page.index = data;
    return data;
  }
  const total = Number(response.headers.get("content-length")) || 0;
  const reader = response.body.getReader();
  const chunks = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    const soFar = (received / 1048576).toFixed(1);
    statusLine.textContent = total
      ? `Loading the catalogue… ${soFar} of ${(total / 1048576).toFixed(1)} MB`
      : `Loading the catalogue… ${soFar} MB`;
  }
  const bytes = new Uint8Array(received);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  const data = JSON.parse(new TextDecoder().decode(bytes));
  App.page.index = data;
  return data;
}

function runSearch(value) {
  try {
    renderSearch(App.page.search(value, 8));
  } catch (error) {
    results.replaceChildren(el("p", "empty", "The catalogue is still loading. Try again in a moment."));
    console.error(error);
  }
}

form.addEventListener("submit", event => {
  event.preventDefault();
  runSearch(input.value);
});

boot().then(() => {
  // A link can carry the query, so a shared link opens on the same answer.
  const shared = new URLSearchParams(location.search).get("q");
  if (shared) {
    input.value = shared;
    runSearch(shared);
  }
});
