# MedS Hub — a price you can check

An open agentic website over the MedS Hub catalogue of Egyptian medicines, built for the
[Cognizant Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/).

**Live site: https://minasami.github.io/cognizant-agentic-web/**

Ask it what a medicine costs in Egypt, and the answer comes from a signed catalogue record
rather than from a language model's memory. Every answer carries the catalogue version, the
date its prices were taken, and the signature of that catalogue. It also says what the
catalogue does not know: there is no official Authority price field, pack size is not
recorded, and an active ingredient is recorded on only 24,126 of 85,895 records.

Three agents run in the visitor's browser on the visitor's own model key. Four read-only site
actions ground every answer in the catalogue. Nothing on the site can order, reserve or pay,
so a model cannot change the page or spend anything.

## Conformance

Checked against the organizers' own Stage 1 script (`conformance/check_site.mjs` from
[cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web), commit
`588a6b150af31d513a3a8df1be2349d51eabeb58`):

- **PASS on this site's live HTTPS origin: 26 pass, 0 warn, 2 info** (26 Dec 2026). Output:
  [artifacts/conformance-live.txt](artifacts/conformance-live.txt).
- Against a local `http://127.0.0.1` server the same script gives 25 pass, 1 warn, 2 info; the
  warn is `S2 site.https`, which is only the local address.
- `P2 page.model` is info because the check ran without a model key; the page's requests to
  the router are unchanged by that.
- `P4 page.asks` is info because no action an agent can call is irreversible.
- 11 unit tests pass: `node --test "tests/*.test.mjs"`.

The build's own notes, including the hosting headers and how the index is made, are in
[docs/build-notes.md](docs/build-notes.md). The full conformance output is in
[artifacts/conformance-local.txt](artifacts/conformance-local.txt).

## What is in here

| Path | What it is |
| --- | --- |
| `index.html`, `styles.css`, `assistant.css` | The page: a catalogue search and the assistant mount. |
| `ui.js` | The page's own search. It calls the same functions the site actions wrap. |
| `app.js` | Catalogue logic: load the index, search, one record, same-ingredient alternatives, status. |
| `site-actions.js` | The four read-only actions the agents call as `website_*` tools. |
| `site.js` | Boots the runtime with this site's greeting. No irreversible actions, so no dialogs. |
| `meds_hub_catalog.hocon` | The network's source of truth: three agents. |
| `meds_hub_catalog.network.json` | Generated from the `.hocon` by the organizers' build. Do not edit by hand. |
| `agent-manifest.json`, `agent-mcp.json`, `links.json`, `.well-known/` | The public artifacts another agentic site reads. |
| `runtime/` | The reference browser runtime, copied unchanged (Apache-2.0, Cognizant AI Lab). |
| `catalog-index.json` | The compact agent index, 85,895 rows, 11.5 MB (~1.6 MB brotli). |
| `scripts/build-agent-index.mjs` | Rebuilds that index from the signed catalogue distribution. |
| `tests/actions.test.mjs` | 11 tests over the real page code and the real index. |
| `docs/` | Scope brief, video script, submission text, build notes. |
| `artifacts/` | Conformance output and screenshots. |

## Run it

```shell
# serve the site locally
npx serve .            # or any static server; the page needs no build step

# rebuild the agent index from the signed distribution (33 MB of snapshot parts)
node scripts/build-agent-index.mjs <catalog-dir> catalog-index.json

# re-check conformance against the organizers' script
git clone https://github.com/cognizant-ai-labs/agentic-web.git
node agentic-web/conformance/check_site.mjs http://127.0.0.1:3000/ --local-site

# tests
node --test "tests/*.test.mjs"
```

The site is static. There is no server, no database and no build step to serve it: the
catalogue index is a file, and the agents run in the browser.

## The catalogue behind it

The MedS Hub catalogue is published as a signed distribution: an Ed25519-signed manifest
(`kid msh-cat-ed25519-56500e1f7dd138d0`) with a SHA-256 per part, 85,895 records in five
parts, published 2026-10-12. The agent index is built from those parts, dropping placeholder
values recorded as an active ingredient on 8,469 records, which otherwise made every
placeholder record look like an equivalent of every other one.

Facts the agents report rather than smooth over:

- 85,834 records carry a price; 78,447 are backed by a verified dataset.
- An active ingredient is recorded on 24,126 records (28%), so equivalents exist for less
  than a third of the catalogue and the agents say so.
- No pack size and no official Authority price field exist in the catalogue at all. Both are
  reported as "not recorded" and never inferred.
- Paracetamol and acetaminophen are the same molecule and the catalogue spells it both ways;
  matching treats them as one substance.
- A signature proves where a record came from, not when its price was last true. That is why
  the date is on every answer.

## Attribution and licence

The site's own code (the page, the actions, the network definition, the index builder and the
tests) is Apache-2.0; see [LICENSE](LICENSE). `runtime/` is the reference runtime from
[cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web), Apache-2.0,
copied unchanged, with its own `LICENSE.txt`. See [NOTICE](NOTICE).

The catalogue data belongs to MedS Hub and is served from `medshub.tech` under its own signed
distribution; this repository only carries the compact index derived from it.
