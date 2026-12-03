import { test } from "node:test";
import assert from "node:assert/strict";
import { bareEmail, sendOrderEmail, orderEmailSubject, orderEmailHtml } from "./notify.js";
import { envWithFunctionKey } from "./store.js";

const order = {
  $id: "ord_1",
  buyer_type: "pharmacy",
  buyer_name: "Test Pharmacy",
  buyer_licence: "PH-0001",
  buyer_phone: "+201000000000",
  buyer_city: "Cairo",
  company_slug: "acme-pharma",
  company_name: "Acme Pharma",
  product_name: "Example 500 mg tablets",
  quantity: 20,
  buyer_verified: false,
  note: "",
};

const baseEnv = {
  APPWRITE_ENDPOINT: "https://example.cloud.appwrite.io/v1",
  APPWRITE_PROJECT_ID: "proj_test",
  APPWRITE_API_KEY: "fn_test_key_do_not_log",
  B2B_FROM_EMAIL: "b2b@medicinesupport.app",
  B2B_ADMIN_EMAIL: "admin@example.com",
};

function capture() {
  const sent = [];
  const fetchImpl = async (url, init) => {
    sent.push({ url, init, body: JSON.parse(init.body) });
    return { ok: true, json: async () => ({ $id: "msg_1", status: "processing" }) };
  };
  return { sent, fetchImpl };
}

test("bareEmail accepts raw addresses and Name <email>, rejects junk", () => {
  assert.equal(bareEmail("orders@acme.example"), "orders@acme.example");
  assert.equal(bareEmail("MedS Hub <b2b@medicinesupport.app>"), "b2b@medicinesupport.app");
  assert.equal(bareEmail("  ADMIN@Example.COM  "), "admin@example.com");
  assert.equal(bareEmail(""), "");
  assert.equal(bareEmail("not-an-email"), "");
  assert.equal(bareEmail("a@b ev@il"), "");
  assert.equal(bareEmail("@"), "");
  assert.equal(bareEmail("a@"), "");
  assert.equal(bareEmail("@b.com"), "");
});

test("sendOrderEmail posts to Appwrite Messaging with emails[] and no Resend URL or from field", async () => {
  const { sent, fetchImpl } = capture();
  const out = await sendOrderEmail({ ...baseEnv, B2B_REPLY_TO_EMAIL: "Support <ops@medicinesupport.app>" }, order, "admin", "Admin <admin@example.com>", fetchImpl);
  assert.equal(out.sent, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, "https://example.cloud.appwrite.io/v1/messaging/messages/email");
  assert.ok(!/resend/i.test(sent[0].url));
  assert.equal(sent[0].init.method, "POST");
  assert.equal(sent[0].init.headers["x-appwrite-project"], "proj_test");
  assert.equal(sent[0].init.headers["x-appwrite-key"], "fn_test_key_do_not_log");
  assert.equal(sent[0].init.headers["content-type"], "application/json");
  assert.equal("Authorization" in sent[0].init.headers, false);
  const body = sent[0].body;
  assert.deepEqual(body.emails, ["admin@example.com"]);
  assert.equal(body.to, undefined);
  assert.equal(body.from, undefined);
  assert.equal(body.reply_to, undefined);
  assert.equal(body.replyToEmail, "ops@medicinesupport.app");
  assert.equal(body.html, true);
  assert.equal(body.subject, orderEmailSubject(order, "admin"));
  assert.equal(body.content, orderEmailHtml(order, "admin"));
  assert.match(body.messageId, /^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/);
  assert.ok(sent[0].init.signal, "8s timeout signal is set");
});

test("sendOrderEmail uses APPWRITE_FUNCTION_* runtime vars and omits replyToEmail when unset", async () => {
  const { sent, fetchImpl } = capture();
  const out = await sendOrderEmail(
    {
      APPWRITE_FUNCTION_API_ENDPOINT: "https://fra.cloud.appwrite.io/v1/",
      APPWRITE_FUNCTION_PROJECT_ID: "6a54ac3a00272c02d6e0",
      APPWRITE_FUNCTION_API_KEY: "runtime_key",
      B2B_FROM_EMAIL: "MedS Hub <b2b@medicinesupport.app>",
    },
    order,
    "company",
    "orders@acme.example",
    fetchImpl,
  );
  assert.equal(out.sent, true);
  assert.equal(sent[0].url, "https://fra.cloud.appwrite.io/v1/messaging/messages/email");
  assert.equal(sent[0].init.headers["x-appwrite-project"], "6a54ac3a00272c02d6e0");
  assert.equal(sent[0].init.headers["x-appwrite-key"], "runtime_key");
  assert.deepEqual(sent[0].body.emails, ["orders@acme.example"]);
  assert.equal("replyToEmail" in sent[0].body, false);
  assert.equal(sent[0].body.from, undefined);
});

test("sendOrderEmail returns email_not_configured without calling fetch when endpoint, key or from is missing", async () => {
  let called = 0;
  const fetchImpl = async () => {
    called += 1;
    return { ok: true };
  };
  const cases = [
    { ...baseEnv, APPWRITE_ENDPOINT: "" },
    { ...baseEnv, APPWRITE_PROJECT_ID: "" },
    { ...baseEnv, APPWRITE_API_KEY: "" },
    { ...baseEnv, B2B_FROM_EMAIL: "" },
    { B2B_FROM_EMAIL: "b2b@medicinesupport.app" },
    {},
  ];
  for (const env of cases) {
    const out = await sendOrderEmail(env, order, "admin", "admin@example.com", fetchImpl);
    assert.deepEqual(out, { sent: false, reason: "email_not_configured" }, JSON.stringify(env));
  }
  assert.equal(called, 0);
});

test("sendOrderEmail does not use RESEND_API_KEY and still requires Appwrite config", async () => {
  let called = 0;
  const out = await sendOrderEmail(
    { ...baseEnv, APPWRITE_API_KEY: "", RESEND_API_KEY: "re_should_be_ignored" },
    order,
    "admin",
    "admin@example.com",
    async () => {
      called += 1;
      return { ok: true };
    },
  );
  assert.deepEqual(out, { sent: false, reason: "email_not_configured" });
  assert.equal(called, 0);
});

test("sendOrderEmail returns missing_recipient for empty or invalid addresses and does not fetch", async () => {
  let called = 0;
  const fetchImpl = async () => {
    called += 1;
    return { ok: true };
  };
  for (const to of ["", "   ", "not-an-email", null, undefined]) {
    const out = await sendOrderEmail(baseEnv, order, "admin", to, fetchImpl);
    assert.deepEqual(out, { sent: false, reason: "missing_recipient" });
  }
  assert.equal(called, 0);
});

test("sendOrderEmail returns email_failed on a non-OK response or a thrown fetch, and never throws", async () => {
  const failed = await sendOrderEmail(baseEnv, order, "admin", "admin@example.com", async () => ({ ok: false, status: 401 }));
  assert.deepEqual(failed, { sent: false, reason: "email_failed" });
  const thrown = await sendOrderEmail(baseEnv, order, "company", "orders@acme.example", async () => {
    throw new Error("network down");
  });
  assert.deepEqual(thrown, { sent: false, reason: "email_failed" });
});

test("sendOrderEmail never logs the API key or the raw env", async () => {
  const logs = [];
  const original = { log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug };
  for (const level of Object.keys(original)) {
    console[level] = (...args) => {
      logs.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
      original[level](...args);
    };
  }
  try {
    await sendOrderEmail(baseEnv, order, "admin", "admin@example.com", async () => ({ ok: true }));
    await sendOrderEmail(baseEnv, order, "admin", "admin@example.com", async () => {
      throw new Error("no");
    });
  } finally {
    Object.assign(console, original);
  }
  const joined = logs.join("\n");
  assert.doesNotMatch(joined, /fn_test_key_do_not_log/);
  assert.doesNotMatch(joined, /x-appwrite-key/i);
});

test("sendOrderEmail prefers the forwarded scoped function key over a static APPWRITE_API_KEY", async () => {
  const { sent, fetchImpl } = capture();
  const out = await sendOrderEmail(
    { ...baseEnv, APPWRITE_API_KEY: "static_key_without_messaging", APPWRITE_FUNCTION_API_KEY: "scoped_runtime_key" },
    order,
    "admin",
    "admin@example.com",
    fetchImpl,
  );
  assert.equal(out.sent, true);
  assert.equal(sent[0].init.headers["x-appwrite-key"], "scoped_runtime_key");
});

test("sendOrderEmail uses COMPANY_APPROVAL_FROM_EMAIL and CARE_NETWORK_SUPPORT_EMAIL fallbacks", async () => {
  const { sent, fetchImpl } = capture();
  const out = await sendOrderEmail(
    {
      ...baseEnv,
      B2B_FROM_EMAIL: "   ",
      COMPANY_APPROVAL_FROM_EMAIL: "b2b@medicinesupport.app",
      B2B_REPLY_TO_EMAIL: "  ",
      CARE_NETWORK_SUPPORT_EMAIL: "ops@medicinesupport.app",
    },
    order,
    "company",
    "orders@acme.example",
    fetchImpl,
  );
  assert.equal(out.sent, true);
  assert.equal(sent[0].body.replyToEmail, "ops@medicinesupport.app");
  assert.equal(sent[0].body.from, undefined);
});

test("whitespace-only endpoint, project or key is treated as not configured", async () => {
  let called = 0;
  const fetchImpl = async () => {
    called += 1;
    return { ok: true };
  };
  for (const extra of [{ APPWRITE_ENDPOINT: "  " }, { APPWRITE_PROJECT_ID: "  " }, { APPWRITE_API_KEY: "  " }]) {
    const out = await sendOrderEmail({ ...baseEnv, ...extra }, order, "admin", "admin@example.com", fetchImpl);
    assert.deepEqual(out, { sent: false, reason: "email_not_configured" }, JSON.stringify(extra));
  }
  assert.equal(called, 0);
});

test("envWithFunctionKey copies x-appwrite-key so sendOrderEmail can use the scoped key", async () => {
  const env = envWithFunctionKey(
    { APPWRITE_ENDPOINT: "https://example.cloud.appwrite.io/v1", APPWRITE_PROJECT_ID: "proj_test", B2B_FROM_EMAIL: "b2b@medicinesupport.app" },
    { "X-Appwrite-Key": "header_scoped_key" },
  );
  assert.equal(env.APPWRITE_FUNCTION_API_KEY, "header_scoped_key");
  const { sent, fetchImpl } = capture();
  const out = await sendOrderEmail(env, order, "admin", "admin@example.com", fetchImpl);
  assert.equal(out.sent, true);
  assert.equal(sent[0].init.headers["x-appwrite-key"], "header_scoped_key");
});

test("envWithFunctionKey does not overwrite APPWRITE_FUNCTION_API_KEY when the header is absent", () => {
  const env = envWithFunctionKey(
    { APPWRITE_API_KEY: "static_key", APPWRITE_FUNCTION_API_KEY: "already_scoped" },
    {},
  );
  assert.equal(env.APPWRITE_FUNCTION_API_KEY, "already_scoped");
  assert.equal(env.APPWRITE_API_KEY, "static_key");
});

test("sendOrderEmail falls back from whitespace-only FUNCTION_* vars to APPWRITE_* vars", async () => {
  const { sent, fetchImpl } = capture();
  const out = await sendOrderEmail(
    {
      APPWRITE_FUNCTION_API_ENDPOINT: "  ",
      APPWRITE_FUNCTION_PROJECT_ID: "  ",
      APPWRITE_FUNCTION_API_KEY: "  ",
      APPWRITE_ENDPOINT: "https://example.cloud.appwrite.io/v1",
      APPWRITE_PROJECT_ID: "proj_test",
      APPWRITE_API_KEY: "static_ok",
      B2B_FROM_EMAIL: "b2b@medicinesupport.app",
    },
    order,
    "admin",
    "admin@example.com",
    fetchImpl,
  );
  assert.equal(out.sent, true);
  assert.equal(sent[0].url, "https://example.cloud.appwrite.io/v1/messaging/messages/email");
  assert.equal(sent[0].init.headers["x-appwrite-project"], "proj_test");
  assert.equal(sent[0].init.headers["x-appwrite-key"], "static_ok");
});
