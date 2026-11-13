import { createHash } from "node:crypto";

function stableId(prefix, value) {
  return `${prefix}${createHash("sha256").update(String(value)).digest("hex").slice(0, 20)}`;
}

export function workspaceDocumentId(kind, value) {
  if (kind === "profile") return stableId("p", value);
  if (kind === "member") return stableId("m", value);
  if (kind === "verified") return stableId("v", value);
  if (kind === "relationship") return stableId("r", value);
  if (kind === "product") return stableId("w", value);
  return stableId("d", `${kind}:${value}`);
}

