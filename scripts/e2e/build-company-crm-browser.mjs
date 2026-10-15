import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const web = resolve(root, "apps/web");
const require = createRequire(resolve(web, "package.json"));
const viteRequire = createRequire(require.resolve("vite"));
const { build } = viteRequire("esbuild");
const output = resolve(
  process.argv[2] || resolve(root, ".tmp/company-crm-browser"),
);
await mkdir(output, { recursive: true });
const fixture = resolve(web, "src/__fixtures__/company-crm-browser.tsx");
const realClient = resolve(web, "src/lib/company-crm.ts");
await build({
  entryPoints: [fixture],
  outfile: resolve(output, "app.js"),
  bundle: true,
  minify: true,
  platform: "browser",
  jsx: "automatic",
  tsconfig: resolve(web, "tsconfig.json"),
  define: { "process.env.NODE_ENV": '"production"', "import.meta.env": "{}" },
  plugins: [
    {
      name: "synthetic-crm-only",
      setup(b) {
        b.onResolve({ filter: /^@\/lib\/company-crm$/ }, () => ({
          path: "crm-fixture",
          namespace: "fixture",
        }));
        b.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
          contents: `export {fixtureRequest as crmRequest} from ${JSON.stringify(fixture)}; export {moneyToMinor} from ${JSON.stringify(realClient)};`,
          resolveDir: web,
        }));
      },
    },
  ],
});
const cssNames = (await import("node:fs/promises")).readdir;
const css = (await cssNames(resolve(web, "dist/public/assets"))).find((name) =>
  name.endsWith(".css"),
);
if (!css)
  throw new Error(
    "Build the web app first to provide the production stylesheet.",
  );
await writeFile(
  resolve(output, "style.css"),
  await readFile(resolve(web, "dist/public/assets", css)),
);
await writeFile(
  resolve(output, "form.html"),
  '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src &apos;self&apos;; connect-src &apos;none&apos;; script-src &apos;self&apos;; style-src &apos;self&apos; &apos;unsafe-inline&apos;"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>CRM synthetic browser fixture</title><link rel="stylesheet" href="./style.css"></head><body><div id="root"></div><script src="./app.js"></script></body></html>',
);
await writeFile(
  resolve(output, "index.html"),
  '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>CRM responsive checks</title><style>body{font:16px system-ui;margin:16px}button{padding:8px;margin:4px}iframe{display:block;border:1px solid #ddd;height:1100px;width:1200px;max-width:100%}</style></head><body><h1>CRM responsive checks</h1><p>Actual CRM component, synthetic responses. No live backend access.</p><button id="desktop">Desktop preview (1200px)</button><button id="mobile">Mobile preview (375px)</button><iframe id="preview" title="CRM preview" src="./form.html"></iframe><script>const frame=document.getElementById("preview");document.getElementById("desktop").onclick=()=>frame.style.width="1200px";document.getElementById("mobile").onclick=()=>frame.style.width="375px";</script></body></html>',
);
await writeFile(
  resolve(output, "package.json"),
  JSON.stringify(
    {
      private: true,
      scripts: {
        build:
          "mkdir -p dist && cp app.js style.css index.html form.html dist/",
      },
    },
    null,
    2,
  ),
);
console.log(`Synthetic browser fixture built: ${output}`);
