// eda-tariff-sync on AWS, running OUTSIDE the VPC (needs internet for its source site; no NAT gateway).
// The unmodified Appwrite handler (functions/eda-tariff-sync/src/main.js) is loaded with its Appwrite endpoint pointed at
// the adapter sentinel; its Appwrite REST calls become lambda:Invoke calls to the in-VPC catalog gateway.
// Behind WRITES_ENABLED (default off).
import { wrap } from "./lib/appwrite-context.mjs";
import { gate } from "./lib/flag.mjs";
import { installRestAdapter, lambdaInvoker, SENTINEL } from "./lib/appwrite-rest-adapter.mjs";

process.env.APPWRITE_ENDPOINT = SENTINEL;
process.env.APPWRITE_API_KEY ||= "aws-gateway"; // not a credential; the handler only checks it is set
let ready;
async function init() {
  installRestAdapter(globalThis.__mshGatewayInvoke || (await lambdaInvoker(process.env.GATEWAY_FUNCTION)));
  return wrap((await import("./main.js")).default, { pathPrefix: "/writers/eda-tariff-sync" });
}
export const handler = gate(async (event) => (await (ready ||= init()))(event), "eda-tariff-sync");
