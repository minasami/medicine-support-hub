import assert from "node:assert/strict";
import { test } from "node:test";
import { createHandler, handlers } from "../../api/[operation].mjs";

function response() {
  return { statusCode: 200, headers: {}, setHeader(k,v) { this.headers[k] = v; }, end(body) { this.body = body; } };
}

test("every existing URL dispatches without changing request, body or query", async () => {
  for (const name of Object.keys(handlers)) {
    const req = { url: "/api/" + name + "?id=42", method: "POST", query: { id: "42" }, body: { action: "test" }, headers: { authorization: "synthetic" } };
    const res = response();
    let called = 0;
    const handler = createHandler({ [name]: async () => ({ default: (actualReq, actualRes) => {
      assert.equal(actualReq, req);
      assert.equal(actualRes, res);
      called++;
      actualRes.statusCode = 401;
      actualRes.end("Unauthorized");
    } }) });
    await handler(req, res);
    assert.equal(called, 1);
    assert.equal(res.statusCode, 401);
    assert.equal(res.body, "Unauthorized");
  }
});

test("unknown paths and query overrides cannot select a handler", async () => {
  let called = 0;
  const handler = createHandler({ "admin-ocr": async () => { called++; } });
  for (const url of ["/api/unknown?operation=admin-ocr", "/api/__proto__", "/api/constructor", "/api/admin-ocr/extra", "/api/%61dmin-ocr", "/api/_platform-server"]) {
    const res = response();
    await handler({ url, query: { operation: "admin-ocr" } }, res);
    assert.equal(res.statusCode, 404);
  }
  assert.equal(called, 0);
});

test("real handler modules still import and expose their original entrypoint", async () => {
  for (const load of Object.values(handlers)) {
    const module = await load();
    assert.equal(typeof module.default, "function");
  }
});

test("handler failures are propagated rather than reported as success", async () => {
  const failure = new Error("Backend unavailable");
  const handler = createHandler({ "admin-ocr": async () => ({ default: () => { throw failure; } }) });
  await assert.rejects(handler({ url: "/api/admin-ocr" }, response()), e => e === failure);
});

test("Vercel CommonJS-wrapped default handlers dispatch with unchanged arguments", async () => {
  const req = { url: "/api/admin-ocr" };
  const res = response();
  const handler = createHandler({ "admin-ocr": async () => ({ default: { default: (a,b) => {
    assert.equal(a, req);
    assert.equal(b, res);
    b.statusCode = 401;
    b.end("Unauthorized");
  } } }) });
  await handler(req, res);
  assert.equal(res.statusCode, 401);
});

test("invalid module exports fail explicitly", async () => {
  const handler = createHandler({ "admin-ocr": async () => ({ default: {} }) });
  await assert.rejects(handler({ url: "/api/admin-ocr" }, response()), /API handler unavailable/);
});
