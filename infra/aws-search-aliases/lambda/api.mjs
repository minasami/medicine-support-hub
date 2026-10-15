// Lambda entry for the alias API (in the VPC, next to RDS). Reviewer routes are protected by the HTTP API
// Lambda authorizer (authorizer.mjs), which verifies the Appwrite JWT outside the VPC; this function only
// trusts the reviewer id that API Gateway puts in requestContext.authorizer.lambda (never a client header).
import { makeHandler, reviewerFromEvent } from '../handler.mjs';
import { pool } from './db.mjs';

const salt = async () => {
  const { rows } = await pool.query(`INSERT INTO search.daily_salt (day) VALUES (current_date) ON CONFLICT (day) DO UPDATE SET day = EXCLUDED.day RETURNING salt`);
  return rows[0].salt;
};
const inner = makeHandler({ db: pool, salt, verifyReviewer: async (_jwt, ev) => reviewerFromEvent(ev) });
export const handler = async (ev) => {
  try { return await inner(ev); } catch (e) { console.error('alias api', e.message); return { statusCode: 500, body: '{"error":"internal"}' }; }
};
