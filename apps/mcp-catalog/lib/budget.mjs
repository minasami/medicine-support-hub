// Durable cost ceiling for the MCP endpoint.
//
// The per-client limiter in limits.mjs lives in the memory of one serverless instance, so N clients
// (and N instances) multiply the bill. This module is the account-level ceiling: one counter for the
// whole endpoint per UTC day and one per UTC month, kept in DynamoDB so a cold start, a scale-out or a
// redeploy cannot reset it.
//
// Cost of the mechanism: the table is provisioned at 5 read and 5 write capacity units, which sits
// inside DynamoDB's always-free allowance (25 GB, 25 RCU, 25 WCU of provisioned capacity), and expired
// counter items are removed by TTL at no charge. Two small UpdateItem calls per request.
//
// Failure policy: fail closed. If the counter cannot be read or written, the endpoint answers
// "temporarily unavailable" instead of serving unbounded traffic.

import { DynamoDBClient, UpdateItemCommand } from "@aws-sdk/client-dynamodb";

const num = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export const BUDGET = {
  table: process.env.MSH_MCP_BUDGET_TABLE || "meds-hub-mcp-budget",
  dayCap: num(process.env.MSH_MCP_DAY_CAP, 20000),
  monthCap: num(process.env.MSH_MCP_MONTH_CAP, 600000),
  /** The public interaction check keeps its own counters: a busy safety page must not spend the assistants' budget. */
  interactionsDayCap: num(process.env.MSH_IX_DAY_CAP, 20000),
  interactionsMonthCap: num(process.env.MSH_IX_MONTH_CAP, 600000),
};

const client = new DynamoDBClient({ region: process.env.AWS_REGION || "us-east-1" });

function periodKeys(now) {
  const iso = new Date(now).toISOString();
  return { day: `day#${iso.slice(0, 10)}`, month: `month#${iso.slice(0, 7)}` };
}

function secondsUntilTomorrow(now) {
  const d = new Date(now);
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  return Math.max(1, Math.ceil((next - now) / 1000));
}

function secondsUntilNextMonth(now) {
  const d = new Date(now);
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  return Math.max(1, Math.ceil((next - now) / 1000));
}

/** Add one to a counter item and return the new total. */
async function bump(pk, expiresAt) {
  const out = await client.send(
    new UpdateItemCommand({
      TableName: BUDGET.table,
      Key: { pk: { S: pk } },
      UpdateExpression: "SET expiresAt = :exp ADD #c :one",
      ExpressionAttributeNames: { "#c": "count" },
      ExpressionAttributeValues: { ":one": { N: "1" }, ":exp": { N: String(expiresAt) } },
      ReturnValues: "ALL_NEW",
    }),
  );
  return Number(out.Attributes?.count?.N || 0);
}

/**
 * Charge one request against the durable budget.
 * Returns { ok: true, dayUsed, monthUsed } or { ok: false, scope, used, limit, retryAfter }.
 *
 * `prefix` separates counters for a different public surface sharing the same table; the caps default
 * to the endpoint's own. Nothing here is shared between surfaces unless a caller asks for it.
 */
export async function takeBudget(now = Date.now(), opts = {}) {
  const prefix = opts.prefix || "";
  const dayCap = num(opts.dayCap, BUDGET.dayCap);
  const monthCap = num(opts.monthCap, BUDGET.monthCap);
  const periods = periodKeys(now);
  const day = `${prefix}${periods.day}`;
  const month = `${prefix}${periods.month}`;
  const nowSec = Math.floor(now / 1000);

  try {
    // Month first: once the month is spent there is no reason to spend a day-counter write.
    const monthUsed = await bump(month, nowSec + 70 * 86400);
    if (monthUsed > monthCap) {
      return { ok: false, scope: "monthly_budget", used: monthUsed, limit: monthCap, retryAfter: secondsUntilNextMonth(now) };
    }
    const dayUsed = await bump(day, nowSec + 8 * 86400);
    if (dayUsed > dayCap) {
      return { ok: false, scope: "daily_budget", used: dayUsed, limit: dayCap, retryAfter: secondsUntilTomorrow(now) };
    }
    return { ok: true, dayUsed, monthUsed };
  } catch (err) {
    // Fail closed: an unreadable counter must not become an uncapped endpoint.
    return { ok: false, scope: "budget_unavailable", error: String(err?.name || err), retryAfter: 60 };
  }
}
