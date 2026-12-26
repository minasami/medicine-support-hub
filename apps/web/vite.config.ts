import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import runtimeErrorOverlay from "@replit/vite-plugin-runtime-error-modal";
import { appleAppSiteAssociationPlugin } from "./aasa-plugin.ts";

const rawPort = process.env.PORT ?? "5173";
const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const basePath = process.env.BASE_PATH ?? "/";
const isProduction = process.env.NODE_ENV === "production";
const isReplitDevelopment = !isProduction && process.env.REPL_ID !== undefined;

/**
 * Route-aware modulepreload: lazy route chunks normally start downloading only after the entry chunk
 * has run and the router has resolved. For the medicines list/detail routes, a tiny inline script in
 * index.html (first element in <head>) adds <link rel="modulepreload"> for that route's chunk (and its static imports) right
 * away, so they download in parallel with the entry chunk. Same chunks, same code; only earlier.
 */
function routeModulePreload(routes: Array<{ pattern: string; module: string }>): Plugin {
  return {
    name: "route-module-preload",
    apply: "build",
    enforce: "post",
    transformIndexHtml: {
      order: "post",
      handler(html, ctx) {
        const bundle = ctx.bundle;
        if (!bundle) return html;
        const chunks = Object.values(bundle).filter((c): c is Extract<typeof c, { type: "chunk" }> => c.type === "chunk");
        const entry = chunks.find((c) => c.isEntry);
        const inEntry = new Set<string>();
        const walk = (file: string, into: Set<string>) => {
          if (into.has(file)) return;
          into.add(file);
          const c = chunks.find((x) => x.fileName === file);
          for (const dep of c?.imports || []) walk(dep, into);
        };
        if (entry) walk(entry.fileName, inEntry);
        const table: Array<[string, string[]]> = [];
        for (const r of routes) {
          const chunk = chunks.find((c) => c.facadeModuleId && c.facadeModuleId.replace(/\\/g, "/").endsWith(r.module));
          if (!chunk) continue;
          const files = new Set<string>();
          walk(chunk.fileName, files);
          table.push([r.pattern, [...files].filter((f) => !inEntry.has(f))]);
        }
        if (!table.length) return html;
        const base = (ctx.server ? "/" : basePath).replace(/\/?$/, "/");
        const script = `<script>(function(){try{var t=${JSON.stringify(table)},p=location.pathname;for(var i=0;i<t.length;i++){if(new RegExp(t[i][0]).test(p)){for(var j=0;j<t[i][1].length;j++){var l=document.createElement("link");l.rel="modulepreload";l.crossOrigin="";l.href=${JSON.stringify(base)}+t[i][1][j];document.head.appendChild(l);}break;}}}catch(e){}})();</script>`;
        // First thing in <head>: an inline script placed after the stylesheet link would wait for the CSS.
        return html.replace(/<head[^>]*>/i, (m) => m + "\n" + script);
      },
    },
  };
}

/**
 * Build-time exclusion for the emergency screen.
 *
 * The screen is a directory of official sources and carries no clinical text of ours. To keep it
 * that way even if someone adds wording to the clinical module, every build aliases it to an empty
 * stub — there is no mode in which clinical text is compiled in. `scripts/emergency-bundle-check.mjs`
 * runs after the build and fails it if any retired clinical sentence appears in the output.
 */
export default defineConfig(async () => {
  const emergencyAliases = {
    "./clinical-content.ts": path.resolve(import.meta.dirname, "src/lib/emergency/clinical-stub.ts"),
  };
  return {
  base: basePath,
  // A build id the page can put on the service worker's URL. The CDN in front of the site serves
  // /sw.js with a long shared-cache lifetime, so a plain URL can keep answering with an older
  // worker; a per-build query string makes every deploy a cache miss and the browser fetches the
  // worker this build actually shipped.
  define: {
    __MSH_BUILD_ID__: JSON.stringify(process.env.MSH_BUILD_ID || `b${Date.now().toString(36)}`),
  },
  plugins: [
    react(),
    tailwindcss(),
    appleAppSiteAssociationPlugin(),
    routeModulePreload([
      { pattern: "^/medicines/?$", module: "src/pages/medicines-encyclopedia.tsx" },
      { pattern: "^/medicines/[^/]+/?$", module: "src/pages/medicine-detail.tsx" },
    ]),
    ...(!isProduction ? [runtimeErrorOverlay()] : []),
    ...(isReplitDevelopment
      ? [
          await import("@replit/vite-plugin-cartographer").then((m) =>
            m.cartographer({
              root: path.resolve(import.meta.dirname, ".."),
            }),
          ),
          await import("@replit/vite-plugin-dev-banner").then((m) =>
            m.devBanner(),
          ),
        ]
      : []),
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "@assets": path.resolve(import.meta.dirname, "..", "..", "attached_assets"),
      // Empty stubs while the clinical review gate is shut (see the note above defineConfig).
      ...emergencyAliases,
    },
    // @vitejs/plugin-react 6 no longer adds these to resolve.dedupe.
    dedupe: ["react", "react-dom"],
  },
  root: path.resolve(import.meta.dirname),
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true,
    // esnext emits syntax many Android System WebViews cannot parse, so
    // type=module never evaluates and the teal boot UI stays forever.
    // Vite 8's default target is Chrome 111 / Safari 16.4; keep the explicit
    // es2020 + chrome80 floor so Oxc does not emit newer syntax.
    target: ["es2020", "chrome80"],
    // The offline emergency page is precached from the built file names, so the build has to say
    // what those names are: scripts/stamp-offline-sw.mjs reads this manifest after the build.
    manifest: true,
    // Vite 8 minifies with Oxc and no longer depends on esbuild. Keep esbuild
    // (a direct devDependency; peer of Vite 8) so the WebView bundle stays on
    // the minifier this target was shipped with.
    minify: "esbuild",
    // Vite 8 minifies CSS with Lightning CSS. @tailwindcss/vite@4 already
    // emits Lightning CSS, and cssTarget follows build.target above.
    cssMinify: "lightningcss",
    chunkSizeWarningLimit: 2000,
  },
  // The catalog search worker (src/lib/catalog-worker.ts) is bundled as an ES module worker with the
  // same es2020/chrome80 syntax target as the app; catalog-client.ts falls back to in-process search
  // on WebViews that cannot start module workers.
  worker: {
    format: "es",
  },
  server: {
    port,
    strictPort: true,
    host: "0.0.0.0",
    allowedHosts: true,
    fs: {
      strict: true,
    },
  },
  preview: {
    port,
    host: "0.0.0.0",
    allowedHosts: true,
  },
  };
});

