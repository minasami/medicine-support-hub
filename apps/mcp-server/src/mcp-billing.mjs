import { createHmac, timingSafeEqual, createHash } from 'node:crypto';
import { usageRpc, UsageError, subjectKey } from './mcp-governance.mjs';

async function stripe(path, init = {}) {
  const key = process.env.MCP_STRIPE_SECRET_KEY;
  if (!key) throw new UsageError('payments_unavailable');
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    ...init, signal: AbortSignal.timeout(10000),
    headers: { Authorization: `Bearer ${key}`, ...init.headers },
  });
  if (!res.ok) throw new UsageError('payments_unavailable');
  return res.json();
}
export async function createCheckout(auth, args = {}) {
  const price = process.env.MCP_STRIPE_PRICE_ID;
  const credits = Number(process.env.MCP_PAID_PACK_REQUESTS);
  if (!price || !Number.isSafeInteger(credits) || credits < 1 || credits > 100000) throw new UsageError('payments_unavailable');
  if (!auth?.user?.userId) throw new UsageError('authentication_required');
  // A distinct purchase requires an explicit client nonce; retries reuse the same session.
  if (!/^[a-zA-Z0-9_-]{16,80}$/.test(args.purchase_id || '')) throw Object.assign(new Error('purchase_id must be 16–80 letters, numbers, underscores or hyphens'), { code: -32602 });
  const site = new URL(process.env.PUBLIC_SITE_URL || 'https://medicinesupport.app');
  if (site.protocol !== 'https:') throw new UsageError('payments_unavailable');
  const params = new URLSearchParams({ mode: 'payment',
    'line_items[0][price]': price, 'line_items[0][quantity]': '1',
    client_reference_id: subjectKey(auth.user.userId),
    'metadata[mcp_subject]': subjectKey(auth.user.userId),
    'metadata[mcp_credits]': String(credits), 'metadata[mcp_price]': price,
    'metadata[purpose]': 'mcp_request_pack',
    success_url: `${site.origin}/ai-mcp?payment=complete`,
    cancel_url: `${site.origin}/ai-mcp?payment=cancelled`,
  });
  const key = createHash('sha256').update(`${auth.user.userId}:${args.purchase_id}:${price}:${credits}`).digest('hex');
  const session = await stripe('checkout/sessions', { method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Idempotency-Key': `mcp-${key}` }, body: params });
  return { checkout_url: session.url, requests: credits,
    message: 'Review the price and currency on Stripe Checkout before paying. Requests become available only after payment is verified. Buying credits does not remove platform availability or rate limits.' };
}
export function verifyStripeEvent(raw, signature, secret, now = Date.now()) {
  if (!secret || !Buffer.isBuffer(raw)) throw new Error('Invalid webhook configuration/body');
  const fields = String(signature || '').split(',').map(x => x.trim().split('='));
  const t = fields.find(([k]) => k === 't')?.[1];
  if (!/^\d+$/.test(t || '') || Math.abs(now / 1000 - Number(t)) > 300) throw new Error('Expired signature');
  const expected = createHmac('sha256', secret).update(`${t}.`).update(raw).digest();
  const valid = fields.some(([k,v]) => k === 'v1' && /^[a-f0-9]{64}$/i.test(v || '') && timingSafeEqual(expected, Buffer.from(v, 'hex')));
  if (!valid) throw new Error('Invalid signature');
  return JSON.parse(raw.toString('utf8'));
}
export async function fulfillStripeEvent(event) {
  if (['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type)) {
    const id = event.data?.object?.id;
    if (!/^cs_[a-zA-Z0-9_]+$/.test(id || '')) throw new Error('Invalid session');
    // Retrieve current Stripe state, not client redirects or event metadata alone.
    const s = await stripe(`checkout/sessions/${id}?expand[]=line_items&expand[]=payment_intent.latest_charge`);
    if (s.metadata?.purpose !== 'mcp_request_pack') return;
    const lines = s.line_items?.data;
    const count = Number(s.metadata?.mcp_credits);
    const subject = s.metadata?.mcp_subject;
    const intent = s.payment_intent;
    if (s.mode !== 'payment' || s.payment_status !== 'paid' || s.status !== 'complete') return;
    if (!subject || subject !== s.client_reference_id || !Number.isSafeInteger(count) || count < 1 || count > 100000 ||
        lines?.length !== 1 || s.line_items.has_more || lines[0].quantity !== 1 || lines[0].price?.id !== s.metadata.mcp_price ||
        !intent?.id || !intent.latest_charge) throw new Error('Unverified credit purchase');
    // Refunds/disputes may arrive before checkout delivery. Persist tombstones first.
    if (intent.latest_charge.refunded || intent.latest_charge.amount_refunded > 0 || intent.latest_charge.disputed) {
      await usageRpc('mcp_revoke_pack', { p_intent: intent.id });
    }
    await usageRpc('mcp_grant_pack', { p_session: s.id, p_user: subject,
      p_intent: intent.id, p_price: lines[0].price.id, p_credits: count });
  } else if (['charge.refunded','charge.dispute.created'].includes(event.type)) {
    const obj = event.data?.object;
    let intent = obj?.payment_intent;
    if (!intent && obj?.charge) intent = (await stripe(`charges/${encodeURIComponent(obj.charge)}`)).payment_intent;
    if (typeof intent !== 'string' || !intent.startsWith('pi_')) throw new Error('Missing payment intent');
    await usageRpc('mcp_revoke_pack', { p_intent: intent });
  }
}
export async function handleBillingWebhook(req, res) {
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
  if (req.method !== 'POST') return send(405, { error: 'method_not_allowed' });
  let event;
  try {
    let raw;
    if (Buffer.isBuffer(req.body)) raw=req.body;
    else if (typeof req.body === 'string') raw=Buffer.from(req.body);
    else if (req.body) throw new Error('Raw body required');
    else {
      const chunks=[]; let size=0;
      for await (const chunk of req) { size+=chunk.length; if(size>262144) throw new Error('Body too large'); chunks.push(chunk); }
      raw=Buffer.concat(chunks);
    }
    if(raw.length>262144) throw new Error('Body too large');
    event=verifyStripeEvent(raw,req.headers['stripe-signature'],process.env.MCP_STRIPE_WEBHOOK_SECRET);
  } catch { return send(400,{error:'invalid_webhook'}); }
  try { await fulfillStripeEvent(event); return send(200,{received:true}); }
  catch { return send(503,{error:'fulfillment_unavailable'}); } // Stripe retries; no premature processed marker.
}
