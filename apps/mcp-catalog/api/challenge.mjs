// Domain-ownership challenge used by the ChatGPT plugin directory and other MCP registries.
// Set OPENAI_APPS_CHALLENGE to the exact token the portal shows; the endpoint returns it as plain text.
export default function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "no-store");
  const token = process.env.OPENAI_APPS_CHALLENGE;
  if (!token) {
    res.status(404).send("not configured");
    return;
  }
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.status(200).send(token);
}
