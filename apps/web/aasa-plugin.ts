import type { Connect, Plugin } from "vite";
import {
  appleAppSiteAssociationHttp,
  readAppleTeamId,
  syncAppleAppSiteAssociation,
} from "../../scripts/lib/apple-app-site-association.mjs";

const middleware: Connect.NextHandleFunction = (req, res, next) => {
  const url = (req.url || "").split("?")[0];
  if (url !== "/.well-known/apple-app-site-association") {
    next();
    return;
  }
  const http = appleAppSiteAssociationHttp(readAppleTeamId());
  res.statusCode = http.status;
  for (const [key, value] of Object.entries(http.headers)) {
    res.setHeader(key, value);
  }
  res.end(http.body);
};

/** Dev and preview serve AASA as application/json, or 404 when the Team ID is missing. */
export function appleAppSiteAssociationPlugin(): Plugin {
  let outDir = "";
  return {
    name: "apple-app-site-association",
    configResolved(config) {
      outDir = config.build.outDir;
    },
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
    async closeBundle() {
      if (!outDir) return;
      await syncAppleAppSiteAssociation(outDir, readAppleTeamId());
    },
  };
}
