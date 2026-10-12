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
  process.argv[2] || resolve(root, ".tmp/company-crm-live-browser"),
);
await mkdir(output, { recursive: true });
const fixture = resolve(web, "src/__fixtures__/company-crm-live-browser.tsx");

await build({
  entryPoints: [fixture],
  outfile: resolve(output, "app.js"),
  bundle: true,
  minify: true,
  platform: "browser",
  jsx: "automatic",
  tsconfig: resolve(web, "tsconfig.json"),
  define: {
    "process.env.NODE_ENV": '"production"',
    "import.meta.env": JSON.stringify({
      VITE_APPWRITE_ENDPOINT: "https://fra.cloud.appwrite.io/v1",
      VITE_APPWRITE_PROJECT_ID: "6acaa7f2000198cca9e7",
      VITE_PARTNER_SERVICE_ENABLED: "true",
      VITE_COMPANY_CRM_ENABLED: "true",
    }),
  },
  plugins: [
    {
      name: "live-staging-response-loss",
      setup(b) {
        b.onResolve({ filter: /^@\/lib\/company-crm$/ }, () => ({
          path: resolve(web, "src/__fixtures__/company-crm-response-loss.ts"),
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
  resolve(output, "index.html"),
  '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src &apos;self&apos;; connect-src https://fra.cloud.appwrite.io; script-src &apos;self&apos;; style-src &apos;self&apos; &apos;unsafe-inline&apos;"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>CRM live staging checks</title><link rel="stylesheet" href="./style.css"></head><body><div id="root"></div><script src="./app.js"></script></body></html>',
);
await writeFile(
  resolve(output, "package.json"),
  JSON.stringify(
    {
      private: true,
      scripts: {
        build: "mkdir -p dist && cp app.js style.css index.html dist/",
      },
    },
    null,
    2,
  ),
);
console.log(`Live staging browser fixture built: ${output}`);
