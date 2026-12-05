import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  ACCOUNT_DELETION_URL,
  CONFIRM_WORD,
  B2B_DELETED_ITEMS,
  B2B_RETAINED_ITEMS,
  DELETED_ITEMS,
  DELETE_ACCOUNT_FUNCTION_ID,
  PRIVACY_EMAIL,
  RETAINED_ITEMS,
  deletionRequestMailto,
  requestAccountDeletion,
  requestAwsAccountDeletion,
  retentionText,
} from "./account-deletion.ts";

const ARABIC = /[\u0600-\u06FF]/;
const page = readFileSync(new URL("../pages/account-deletion.tsx", import.meta.url), "utf8");
const card = readFileSync(new URL("../components/delete-account-card.tsx", import.meta.url), "utf8");

test("every deleted/retained item and the retention text has English and Arabic", () => {
  assert.ok(DELETED_ITEMS.length >= 5 && RETAINED_ITEMS.length >= 3);
  for (const item of [...DELETED_ITEMS, ...RETAINED_ITEMS, ...B2B_DELETED_ITEMS, ...B2B_RETAINED_ITEMS, retentionText()]) {
    assert.ok(item.en.trim() && !ARABIC.test(item.en), item.en);
    assert.ok(ARABIC.test(item.ar), `missing Arabic for: ${item.en}`);
  }
  assert.match(retentionText().en, /\d+ days/);
});

test("Arabic i18n: every visible string on the page and the card goes through t(en, ar) with Arabic", () => {
  for (const [name, src] of [["page", page], ["card", card]] as const) {
    assert.match(src, /useLanguage\(\)/, name);
    // Each t( call must carry an Arabic second argument.
    const calls = tCalls(src);
    assert.ok(calls.length > 10, `${name}: expected many translated strings`);
    for (const args of calls) {
      assert.ok(ARABIC.test(args) || /\b(APP_NAME|DEVELOPER_NAME|retention|item)\.ar\b/.test(args),
        `${name}: untranslated t(${args.slice(0, 80)}`);
    }
  }
  assert.match(page, /dir=\{language === "ar" \? "rtl" : "ltr"\}/, "page sets RTL for Arabic");
});

test("public page names the app, developer, both paths, and the support email", () => {
  for (const needle of ["APP_NAME", "DEVELOPER_NAME", "PRIVACY_EMAIL", "/account", "deletionRequestMailto", "DELETED_ITEMS", "RETAINED_ITEMS", "retentionText"]) {
    assert.ok(page.includes(needle), needle);
  }
  assert.equal(ACCOUNT_DELETION_URL, "https://medicinesupport.app/account-deletion");
  assert.match(PRIVACY_EMAIL, /^[^@\s]+@[^@\s]+\.[a-z]+$/);
});

test("mailto request contains only what the user typed", () => {
  const link = deletionRequestMailto({ email: " me@example.com ", name: "", details: "Old phone" });
  assert.ok(link.startsWith(`mailto:${PRIVACY_EMAIL}?subject=`));
  const body = decodeURIComponent(link.split("&body=")[1]);
  assert.match(body, /Account email: me@example\.com/);
  assert.match(body, /Details: Old phone/);
  assert.doesNotMatch(body, /Name:/);
});

/** Argument text of every t(...) call, found by paren depth (strings may contain parens). */
function tCalls(src: string): string[] {
  const out: string[] = [];
  const re = /(?<![\w.])t\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    let depth = 1;
    let i = m.index + 2;
    let quote: string | null = null;
    for (; i < src.length && depth > 0; i += 1) {
      const c = src[i];
      if (quote) {
        if (c === "\\") i += 1;
        else if (c === quote) quote = null;
      } else if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "(") depth += 1;
      else if (c === ")") depth -= 1;
    }
    out.push(src.slice(m.index + 2, i - 1));
  }
  return out;
}

type Call = [string, string];
function mockClient(response: { responseStatusCode?: number; responseBody?: string } | Error, jwt: string | Error = "jwt-xyz") {
  const calls: Call[] = [];
  return {
    calls,
    client: {
      async createJWT() {
        if (jwt instanceof Error) throw jwt;
        return { jwt };
      },
      async createExecution(id: string, body: string) {
        calls.push([id, body]);
        if (response instanceof Error) throw response;
        return response;
      },
    },
  };
}

test("client sends only the confirm word and session JWT, never a user id", async () => {
  const { client, calls } = mockClient({ responseStatusCode: 200, responseBody: JSON.stringify({ deleted: true }) });
  assert.deepEqual(await requestAccountDeletion(client, ` ${CONFIRM_WORD} `), { ok: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], DELETE_ACCOUNT_FUNCTION_ID);
  assert.deepEqual(Object.keys(JSON.parse(calls[0][1])).sort(), ["confirm", "jwt"]);
});

test("client refuses without the confirm word and reports server failures", async () => {
  const none = mockClient({ responseStatusCode: 200, responseBody: "{}" });
  assert.equal((await requestAccountDeletion(none.client, "delete")).ok, false);
  assert.equal(none.calls.length, 0);
  const denied = mockClient({ responseStatusCode: 401, responseBody: JSON.stringify({ error: "Sign in again" }) });
  assert.deepEqual(await requestAccountDeletion(denied.client, CONFIRM_WORD), { ok: false, status: 401, message: "Sign in again" });
  const missing = mockClient(new Error("Function with the requested ID could not be found."));
  const out = await requestAccountDeletion(missing.client, CONFIRM_WORD);
  assert.equal(out.ok, false);
  const noJwt = mockClient({ responseStatusCode: 200 }, new Error("401"));
  assert.equal((await requestAccountDeletion(noJwt.client, CONFIRM_WORD)).ok, false);
  assert.equal(noJwt.calls.length, 0);
});

test("public route, footer and privacy policy link to /account-deletion", () => {
  const router = readFileSync(new URL("../app-router.tsx", import.meta.url), "utf8");
  const layout = readFileSync(new URL("../components/layout.tsx", import.meta.url), "utf8");
  const privacy = readFileSync(new URL("../pages/privacy-policy.tsx", import.meta.url), "utf8");
  const account = readFileSync(new URL("../pages/account.tsx", import.meta.url), "utf8");
  assert.match(router, /<Route path="\/account-deletion" component=\{AccountDeletionPage\} \/>/);
  assert.match(layout, /href="\/account-deletion"/);
  assert.match(privacy, /href="\/account-deletion"/);
  assert.match(account, /<DeleteAccountCard/);
});

test("B2B pilot deletion items appear on the public page only behind the pilot flag", () => {
  assert.match(page, /b2bPilotEnabled\(\) \? B2B_DELETED_ITEMS/);
  assert.match(page, /b2bPilotEnabled\(\) \? B2B_RETAINED_ITEMS/);
});

test("AWS deletion: success only when the data call and the sign-in delete both succeed", async () => {
  const calls: unknown[] = [];
  let signIn = 0;
  const okReq = async (p: string, i: unknown) => { calls.push([p, i]); return { deleted: true }; };
  const okSign = async () => { signIn++; };
  assert.deepEqual(await requestAwsAccountDeletion(okReq, okSign, "DELETE"), { ok: true });
  assert.deepEqual(calls, [["/v2/account", { method: "DELETE", body: { confirm: "DELETE" } }]]);
  assert.equal(signIn, 1);
  // data step fails: sign-in must not be touched
  signIn = 0;
  const r1 = await requestAwsAccountDeletion(async () => { throw Object.assign(new Error("Deletion did not complete (images)."), { status: 500 }); }, okSign, "DELETE");
  assert.equal(r1.ok, false); assert.equal(signIn, 0);
  for (const bad of [async () => ({}), async () => null]) {
    assert.equal((await requestAwsAccountDeletion(bad, okSign, "DELETE")).ok, false);
  }
  assert.equal(signIn, 0);
  // sign-in step fails: not a success, says what happened
  const r2 = await requestAwsAccountDeletion(okReq, async () => { throw new Error("NotAuthorizedException"); }, "DELETE");
  assert.equal(r2.ok, false);
  assert.match((r2 as { message: string }).message, /sign-in failed/);
  // wrong confirm word calls nothing
  const wrong = await requestAwsAccountDeletion(async () => { throw new Error("must not be called"); }, okSign, "delete");
  assert.equal(wrong.ok, false);
});
