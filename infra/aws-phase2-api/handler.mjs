// MedS Hub Phase 2 API: writes and non-catalog reads for Rx, profiles and contributions (API Gateway HTTP API v2).
// Identity comes only from the authorizer (lambda/auth.mjs). Every query runs in one transaction as the non-owner role
// app_api with msh.subject set, so RLS in migrations/001-app-schema.sql is the second line of defence behind these checks.
// Responses use Appwrite document shape ($id, $createdAt, $updatedAt + attributes) so web components keep their types.
import { randomUUID } from 'node:crypto';
import { withSubject, identityFromEvent, SUBJECT_RE } from './lambda/auth.mjs';
import { makeEraser } from './lambda/account-erase.mjs';
import { presignPut, presignGet } from './lambda/presign.mjs';
import { parsePrescriptionText } from './lambda/rx-parse.mjs';

const LOCKED = new Set(['confirmed', 'preparing', 'ready', 'delivered']);
const MAX_ITEMS = 50;
const ROW_META = new Set(['id', 'created_at', 'updated_at', 'extra']);
const iso = v => (v instanceof Date ? v.toISOString() : v == null ? v : new Date(v).toISOString());
export const toDoc = (row, idKey = 'id') => {
  if (!row) return row;
  const doc = { $id: row[idKey], $createdAt: iso(row.created_at), $updatedAt: iso(row.updated_at) };
  for (const [k, v] of Object.entries(row)) if (!ROW_META.has(k)) doc[k] = k === 'timestamp' ? iso(v) : v;
  return doc;
};

export const makeHandler = ({ pool, enabled = process.env.PHASE2_API_ENABLED === 'true', erase = makeEraser() }) => async event => {
  const response = (statusCode, body) => ({ statusCode, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(body) });
  if (!enabled) return response(503, { error: 'Phase 2 API is disabled' });
  const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
  const docId = (value, what = 'id') => { if (typeof value !== 'string' || !SUBJECT_RE.test(value)) fail(400, `Invalid ${what}`); return value; };
  const body = allowed => {
    if (event.isBase64Encoded || typeof event.body !== 'string' || Buffer.byteLength(event.body) > 100000) fail(400, 'Invalid request body');
    let value; try { value = JSON.parse(event.body); } catch { fail(400, 'Invalid JSON'); }
    if (!value || Array.isArray(value) || typeof value !== 'object') fail(400, 'Invalid request body');
    const extra = Object.keys(value).filter(k => !allowed.includes(k));
    if (extra.length) fail(400, `Unexpected request fields: ${extra.slice(0, 5).join(',')}`);
    return value;
  };
  const text = (value, max, { optional = false, empty = false } = {}) => {
    if (value === undefined || value === null) { if (optional) return undefined; fail(400, 'Missing text'); }
    if (typeof value !== 'string') fail(400, 'Invalid text');
    const v = value.trim();
    if (v.length > max || (!empty && !v)) fail(400, 'Invalid text');
    return v;
  };
  const num = (value, { min = -Infinity, optional = false } = {}) => {
    if (value === undefined || value === null) { if (optional) return undefined; fail(400, 'Missing number'); }
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min) fail(400, 'Invalid number');
    return value;
  };
  const limit = (dflt, max) => {
    const raw = event.queryStringParameters?.limit ?? String(dflt);
    if (!/^\d{1,3}$/.test(raw) || Number(raw) < 1 || Number(raw) > max) fail(400, `limit must be 1-${max}`);
    return Number(raw);
  };
  const p = event.pathParameters || {};
  if (event.routeKey === 'DELETE /v2/account') {
    // Delete my account (images, then the rows in one transaction). The Lambda has no route to Cognito, so the browser deletes the
    // sign-in itself with the user's own token after this answers 200. Every step must succeed, any failure answers 500 naming the step, never a success. All steps can be repeated safely.
    let step = 'request';
    try {
      if (body(['confirm']).confirm !== 'DELETE') fail(400, 'Type DELETE to confirm');
      if (!erase.configured) fail(503, 'Account deletion is not configured');
      const { subject } = identityFromEvent(event);
      step = 'images'; const images = await erase.deleteImages(subject);
      step = 'data'; const summary = await withSubject(pool, event, async db => (await db.query('SELECT app.delete_my_data() AS summary')).rows[0].summary);
      return response(200, { data: { deleted: true, images, summary } });
    } catch (error) {
      if (error.status) return response(error.status, { error: error.message });
      console.error(JSON.stringify({ msg: 'phase2-api delete-account failed', step, code: error.code ?? error.name ?? null }));
      return response(500, { error: `Deletion did not complete (${step}). Nothing was reported as finished, try again.` });
    }
  }
  try {
    return await withSubject(pool, event, async (db, me) => {
      const one = async (sql, params) => (await db.query(sql, params)).rows[0];
      const all = async (sql, params) => (await db.query(sql, params)).rows;
      const orderFor = async (id, lock = false) => {
        const order = await one(`SELECT *, app.order_role(id) AS my_role FROM app.orders WHERE id=$1${lock ? ' FOR UPDATE' : ''}`, [docId(id, 'order id')]);
        if (!order) fail(404, 'Order not found'); // RLS hides orders the caller is not part of: same 404 as missing
        return order;
      };
      let result, status = 200;
      switch (event.routeKey) {
        // ------------------------------------------------------------ profiles
        case 'GET /v2/profiles/me':
          result = toDoc(await one('SELECT * FROM app.user_profiles WHERE user_id=$1', [me])) ?? null;
          break;
        case 'PUT /v2/profiles/me': {
          const b = body(['display_name']);
          const name = text(b.display_name, 200, { empty: true });
          // Same semantics as the Appwrite shim in patient-auth.tsx: one profile per user, document id = user id.
          result = toDoc(await one(`INSERT INTO app.user_profiles(id,user_id,display_name) VALUES($1,$1,$2)
            ON CONFLICT (user_id) DO UPDATE SET display_name=EXCLUDED.display_name RETURNING *`, [me, name]));
          break;
        }
        case 'GET /v2/access/me':
          // Labels and prefs that used to live on the Appwrite account. Read-only, own row only (RLS). Navigation hint, not authorization.
          result = toDoc(await one('SELECT user_id, email, labels, prefs, created_at, updated_at FROM app.user_access WHERE user_id=$1', [me]), 'user_id') ?? null;
          break;
        case 'GET /v2/trust/me':
          result = toDoc(await one('SELECT * FROM app.user_trust WHERE user_id=$1', [me]), 'user_id') ?? null;
          break;
        // ------------------------------------------------------------ contributions
        case 'POST /v2/contributions': {
          const b = body(['barcode', 'kind', 'medicine_id', 'canonical_id', 'name_en', 'name_ar', 'manufacturer', 'scientific_name', 'notes']);
          const barcode = String(b.barcode ?? '').replace(/\D/g, '');
          if (barcode.length < 8 || barcode.length > 32) fail(400, 'Barcode must be at least 8 digits');
          if (!['link_barcode', 'create_product'].includes(b.kind)) fail(400, 'Invalid kind');
          const medicineId = b.medicine_id == null || b.medicine_id === '' ? undefined : docId(b.medicine_id, 'medicine_id');
          const canonicalId = b.canonical_id == null ? undefined : num(b.canonical_id, { min: 0 });
          if (canonicalId !== undefined && !Number.isInteger(canonicalId)) fail(400, 'Invalid canonical_id');
          const opt = (k, max) => text(b[k], max, { optional: true, empty: true }) || undefined;
          const payload = { barcode, kind: b.kind, medicine_id: medicineId, canonical_id: canonicalId, name_en: opt('name_en', 256), name_ar: opt('name_ar', 256),
            manufacturer: opt('manufacturer', 256), scientific_name: opt('scientific_name', 512), notes: opt('notes', 2000) };
          if (b.kind === 'create_product' && !payload.name_en) fail(400, 'Product name is required');
          if (b.kind === 'link_barcode' && !medicineId && canonicalId === undefined) fail(400, 'Pick an existing medicine');
          // Trust comes from the server-side user_trust row only; client-computed scores are not accepted.
          const trust = (await one('SELECT trust_score FROM app.user_trust WHERE user_id=$1', [me]))?.trust_score ?? null;
          result = toDoc(await one(`INSERT INTO app.drug_contributions(contributor_id,barcode,kind,medicine_id,canonical_id,payload,name_en,name_ar,trust_score_at_submit)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
            [me, barcode, b.kind, medicineId ?? null, canonicalId ?? null, JSON.stringify(payload), payload.name_en ?? null, payload.name_ar ?? null, trust]));
          status = 201; break;
        }
        case 'GET /v2/contributions/mine':
          result = (await all('SELECT * FROM app.drug_contributions WHERE contributor_id=$1 ORDER BY created_at DESC, id LIMIT $2', [me, limit(25, 100)])).map(r => toDoc(r));
          break;
        case 'GET /v2/contributions/{id}':
          result = toDoc(await one('SELECT * FROM app.drug_contributions WHERE id=$1', [docId(p.id)]));
          if (!result) fail(404, 'Contribution not found');
          break;
        // ------------------------------------------------------------ Rx: upload (S3) + create
        case 'POST /v2/rx/uploads/presign': {
          const b = body(['content_type']);
          const ct = text(b.content_type, 64);
          const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic' }[ct];
          if (!ext) fail(400, 'Unsupported image type');
          const bucket = process.env.RX_IMAGE_BUCKET;
          if (!bucket) fail(503, 'Image storage is not configured');
          const key = `rx/${me}/${randomUUID().replace(/-/g, '')}.${ext}`;
          result = {
            upload_url: presignPut({
              bucket, key, region: process.env.AWS_REGION,
              accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
              sessionToken: process.env.AWS_SESSION_TOKEN,
            }),
            image_key: key,
            expires_in: 900,
          };
          status = 201; break;
        }
        case 'GET /v2/rx/consents': {
          const row = await one('SELECT records FROM app.rx_consents WHERE user_id=$1', [me]);
          result = { granted: !!row, records: row ? row.records : [] };
          break;
        }
        case 'PUT /v2/rx/consents': {
          const b = body(['version']);
          const version = text(b.version, 32);
          const at = new Date().toISOString();
          const records = ['prescription_processing', 'cross_border_transfer'].map(type => ({ type, version, timestamp: at }));
          await one(`INSERT INTO app.rx_consents(user_id,records) VALUES($1,$2::jsonb)
            ON CONFLICT (user_id) DO UPDATE SET records=EXCLUDED.records RETURNING user_id`, [me, JSON.stringify(records)]);
          result = { granted: true, records };
          break;
        }
        case 'DELETE /v2/rx/consents':
          await db.query('DELETE FROM app.rx_consents WHERE user_id=$1', [me]);
          result = { granted: false, records: [] };
          break;
        case 'POST /v2/rx/prescriptions': {
          if (!(await one('SELECT 1 AS ok FROM app.rx_consents WHERE user_id=$1', [me]))) fail(403, 'Consent is required before uploading a prescription');
          const b = body(['image_key', 'text', 'ocr_source', 'reviewer_optin']);
          const key = text(b.image_key, 256);
          // The key must be one this caller could have been given: their own folder, our own file name shape.
          if (!new RegExp(`^rx/${me}/[a-f0-9]{32}\\.(jpg|png|webp|heic)$`).test(key)) fail(400, 'Invalid image key');
          const ocrText = typeof b.text === 'string' ? b.text.slice(0, 20000) : '';
          const source = b.ocr_source === undefined ? 'browser' : text(b.ocr_source, 32);
          // Drugs come from the text the browser read: one item per parsed line, weak lines kept and marked low confidence.
          const { medicines, average } = parsePrescriptionText(ocrText);
          const rx = await one(`INSERT INTO app.prescriptions(user_id,image_id,status,ai_parsed_json,confidence_score,parse_source,extra)
            VALUES($1,$2,'review',$3,$4,$5,$6) RETURNING *`,
            [me, key, JSON.stringify(medicines), average, source, JSON.stringify({ reviewer_optin: b.reviewer_optin === true })]);
          const items = [];
          for (const m of medicines)
            items.push(await one(`INSERT INTO app.prescription_items(prescription_id,drug_name,suggested_dose,frequency,duration,confidence,user_edited,status)
              VALUES($1,$2,$3,$4,$5,$6,false,'ai') RETURNING *`, [rx.id, m.drug_name, m.dose, m.frequency, m.duration, m.confidence]));
          result = { prescription: toDoc(rx), items: items.map(r => toDoc(r)) };
          status = 201; break;
        }
        case 'GET /v2/rx/orders': {
          // Two different questions, both answered inside the existing RLS rules. Default (user): my own orders as a patient.
          // scope=pharmacy: the queue of the pharmacies I am a confirmed member of. A pharmacist has no patient orders of their
          // own, so the default question is the wrong one for them; the database already lets a member read their pharmacy's
          // orders (orders RLS: user_id = actor OR is_pharmacy_member(pharmacy_id)), the route just has to ask for them.
          const scope = event.queryStringParameters?.scope ?? 'user';
          if (scope !== 'user' && scope !== 'pharmacy') fail(400, 'scope must be user or pharmacy');
          if (scope === 'pharmacy') {
            result = (await all(`SELECT o.* FROM app.orders o
              JOIN app.pharmacy_members m ON m.pharmacy_id = o.pharmacy_id AND m.user_id = $1
              WHERE m.status = 'confirmed'
              ORDER BY o.created_at DESC, o.id LIMIT $2`, [me, limit(20, 50)])).map(r => ({ ...toDoc(r), my_role: 'pharmacy' }));
          } else {
            result = (await all('SELECT * FROM app.orders WHERE user_id=$1 ORDER BY created_at DESC, id LIMIT $2', [me, limit(20, 50)])).map(r => toDoc(r));
          }
          break;
        }
        // ------------------------------------------------------------ Rx: prescriptions
        // ------------------------------------------------------------ company claims
        // A claim is a request to represent a company, not access to it. Anyone signed in may submit one and read
        // their own; only a platform admin may list them all or decide one. RLS enforces the same rules underneath.
        // The proof document is uploaded straight to S3: the API hands out one PUT and keeps the key.
        case 'POST /v2/company-claims/proofs/presign': {
          const b = body(['content_type']);
          const ct = text(b.content_type, 100);
          const ext = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic' }[ct];
          if (!ext) fail(400, 'Proof must be a PDF or an image (JPG, PNG, WebP or HEIC)');
          const bucket = process.env.CLAIM_PROOF_BUCKET;
          if (!bucket) fail(503, 'Proof storage is not configured');
          const key = `claims/${me}/${randomUUID().replace(/-/g, '')}.${ext}`;
          result = {
            upload_url: presignPut({
              bucket, key, region: process.env.AWS_REGION,
              accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
              sessionToken: process.env.AWS_SESSION_TOKEN,
            }),
            proof_file_key: key,
            expires_in: 900,
          };
          status = 201; break;
        }
        case 'POST /v2/company-claims': {
          const b = body(['company_slug', 'company_name', 'proposed_company_name', 'company_type', 'work_email',
            'user_email', 'mobile_phone', 'role_title', 'website', 'notes', 'proof_file_key', 'proof_file_name',
            'automated_recommendation', 'requested_by']);
          // No document, no claim: the reviewer has to be able to check who is asking.
          const proofKey = text(b.proof_file_key ?? '', 400, { empty: true });
          const proofName = text(b.proof_file_name ?? '', 300, { empty: true });
          if (!proofKey) fail(400, 'A proof document is required to claim a company');
          if (!proofKey.startsWith(`claims/${me}/`)) fail(400, 'That proof document belongs to another account');
          if (!proofName) fail(400, 'The proof document needs a file name');
          const claim = await one(`INSERT INTO app.company_claims(
              user_id, company_slug, company_name, proposed_company_name, company_type, work_email, user_email,
              mobile_phone, role_title, website, notes, proof_file_key, proof_file_name, automated_recommendation, requested_by)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`, [
            me,
            text(b.company_slug ?? '', 120, { empty: true }),
            text(b.company_name ?? '', 200, { empty: true }),
            text(b.proposed_company_name ?? '', 200, { empty: true }),
            text(b.company_type ?? '', 60, { empty: true }),
            text(b.work_email ?? '', 320, { empty: true }).toLowerCase(),
            text(b.user_email ?? '', 320, { empty: true }).toLowerCase(),
            text(b.mobile_phone ?? '', 40, { empty: true }),
            text(b.role_title ?? '', 120, { empty: true }),
            text(b.website ?? '', 300, { empty: true }),
            text(b.notes ?? '', 4000, { empty: true }),
            proofKey,
            proofName,
            text(b.automated_recommendation ?? '', 2000, { empty: true }),
            text(b.requested_by ?? '', 320, { empty: true }),
          ]);
          result = toDoc(claim); status = 201; break;
        }
        case 'GET /v2/company-claims/mine':
          result = (await all('SELECT * FROM app.company_claims WHERE user_id=$1 ORDER BY created_at DESC LIMIT $2',
            [me, limit(20, 50)])).map(r => toDoc(r));
          break;
        case 'GET /v2/company-claims': {
          if (!(await one('SELECT app.is_admin() AS ok')).ok) fail(403, 'Admins only');
          const state = event.queryStringParameters?.status ?? 'pending';
          if (!['pending', 'approved', 'rejected', 'all'].includes(state)) fail(400, 'status must be pending, approved, rejected or all');
          result = (await all(`SELECT * FROM app.company_claims WHERE ($1='all' OR status=$1) ORDER BY created_at DESC LIMIT $2`,
            [state, limit(20, 50)])).map(r => toDoc(r));
          break;
        }
        case 'PATCH /v2/company-claims/{claimId}': {
          if (!(await one('SELECT app.is_admin() AS ok')).ok) fail(403, 'Admins only');
          const b = body(['status', 'reviewer_notes']);
          if (!['approved', 'rejected'].includes(b.status)) fail(400, 'status must be approved or rejected');
          const notes = text(b.reviewer_notes ?? '', 4000, { empty: true });
          const row = await one(`UPDATE app.company_claims
              SET status=$2, is_approved=($2='approved'), reviewer_notes=$3, reviewed_at=now()
            WHERE id=$1 RETURNING *`, [docId(p.claimId, 'claim id'), b.status, notes || null]);
          if (!row) fail(404, 'Claim not found');
          result = toDoc(row); break;
        }
        // The document is private: the claimant and an admin get a short-lived link, nobody else.
        case 'GET /v2/company-claims/{claimId}/proof': {
          const claim = await one('SELECT user_id, proof_file_key FROM app.company_claims WHERE id=$1', [docId(p.claimId, 'claim id')]);
          if (!claim) fail(404, 'Claim not found');
          const admin = !!(await one('SELECT app.is_admin() AS ok')).ok;
          if (!admin && claim.user_id !== me) fail(403, 'Not your claim');
          if (!claim.proof_file_key) fail(404, 'This claim has no proof document');
          const bucket = process.env.CLAIM_PROOF_BUCKET;
          if (!bucket) fail(503, 'Proof storage is not configured');
          result = {
            url: presignGet({
              bucket, key: claim.proof_file_key, region: process.env.AWS_REGION,
              accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
              sessionToken: process.env.AWS_SESSION_TOKEN, expires: 300,
            }),
            expires_in: 300,
          };
          break;
        }
        case 'GET /v2/rx/prescriptions':
          result = (await all('SELECT * FROM app.prescriptions WHERE user_id=$1 ORDER BY created_at DESC, id LIMIT $2', [me, limit(20, 50)])).map(r => toDoc(r));
          break;
        case 'GET /v2/rx/prescriptions/{id}': {
          const rx = await one('SELECT * FROM app.prescriptions WHERE id=$1', [docId(p.id)]);
          if (!rx) fail(404, 'Prescription not found');
          const items = await all('SELECT * FROM app.prescription_items WHERE prescription_id=$1 ORDER BY created_at, id LIMIT $2', [rx.id, MAX_ITEMS]);
          result = { prescription: toDoc(rx), items: items.map(r => toDoc(r)) };
          break;
        }
        case 'POST /v2/rx/prescriptions/{id}/items': {
          const rx = await one('SELECT id FROM app.prescriptions WHERE id=$1', [docId(p.id)]);
          if (!rx) fail(404, 'Prescription not found');
          const b = body(['drug_name', 'suggested_dose', 'frequency', 'duration']);
          const count = (await one('SELECT count(*)::int AS n FROM app.prescription_items WHERE prescription_id=$1', [rx.id])).n;
          if (count >= MAX_ITEMS) fail(409, 'Too many items');
          result = toDoc(await one(`INSERT INTO app.prescription_items(prescription_id,drug_name,suggested_dose,frequency,duration,confidence,user_edited,status)
            VALUES($1,$2,$3,$4,$5,1,true,'manual') RETURNING *`,
            [rx.id, text(b.drug_name ?? 'New medicine', 256), text(b.suggested_dose ?? '', 128, { empty: true }), text(b.frequency ?? '', 128, { empty: true }), text(b.duration ?? '', 128, { empty: true })]));
          status = 201; break;
        }
        case 'PATCH /v2/rx/prescription-items/{itemId}': {
          const b = body(['drug_name', 'suggested_dose', 'status']);
          const status_ = b.status === undefined ? undefined : text(b.status, 32);
          if (status_ !== undefined && !['ai', 'manual', 'confirmed', 'rejected'].includes(status_)) fail(400, 'Invalid item status');
          result = toDoc(await one(`UPDATE app.prescription_items SET drug_name=COALESCE($2,drug_name), suggested_dose=COALESCE($3,suggested_dose),
            status=COALESCE($4,status), user_edited=true WHERE id=$1 RETURNING *`,
            [docId(p.itemId, 'item id'), text(b.drug_name, 256, { optional: true }) ?? null, text(b.suggested_dose, 128, { optional: true, empty: true }) ?? null, status_ ?? null]));
          if (!result) fail(404, 'Item not found');
          break;
        }
        case 'DELETE /v2/rx/prescription-items/{itemId}': {
          const row = await one('DELETE FROM app.prescription_items WHERE id=$1 RETURNING id', [docId(p.itemId, 'item id')]);
          if (!row) fail(404, 'Item not found');
          result = { $id: row.id, deleted: true };
          break;
        }
        // ------------------------------------------------------------ Rx: pharmacies + orders (port of rx-order-service)
        case 'GET /v2/rx/pharmacies': {
          // Two questions. Default (all): the active pharmacies a patient can pick from. scope=mine: the pharmacies the
          // caller is a confirmed member of, which is how a page knows whether to ask the pharmacy queue question at all.
          // pharmacy_members RLS already limits the answer to the caller's own rows; nothing here widens it.
          const pScope = event.queryStringParameters?.scope ?? 'all';
          if (pScope !== 'all' && pScope !== 'mine') fail(400, 'scope must be all or mine');
          if (pScope === 'mine') {
            result = (await all("SELECT pharmacy_id, status FROM app.pharmacy_members WHERE user_id=$1 AND status='confirmed' ORDER BY pharmacy_id", [me]))
              .map(r => ({ $id: r.pharmacy_id, status: r.status }));
          } else {
            result = (await all('SELECT id,name,lat,lng,address,is_active,created_at,updated_at FROM app.pharmacies WHERE is_active ORDER BY name, id LIMIT $1', [limit(100, 100)])).map(r => toDoc(r));
          }
          break;
        }
        case 'POST /v2/rx/orders': {
          if (!(await one('SELECT 1 AS ok FROM app.rx_consents WHERE user_id=$1', [me]))) fail(403, 'Consent is required before sending an order');
          const b = body(['prescription_id', 'pharmacy_id', 'items']);
          const rxId = docId(b.prescription_id, 'prescription_id'), pharmacyId = docId(b.pharmacy_id, 'pharmacy_id');
          const rx = await one('SELECT id,user_id FROM app.prescriptions WHERE id=$1', [rxId]);
          if (!rx) fail(404, 'Prescription not found'); // RLS: another user's prescription is invisible
          const pharmacy = await one('SELECT id,is_active FROM app.pharmacies WHERE id=$1', [pharmacyId]);
          if (!pharmacy) fail(404, 'Pharmacy not found');
          let items;
          if (b.items === undefined) {
            items = (await all('SELECT drug_name, suggested_dose AS dose, confidence FROM app.prescription_items WHERE prescription_id=$1 ORDER BY created_at, id LIMIT $2', [rxId, MAX_ITEMS]));
          } else {
            if (!Array.isArray(b.items)) fail(400, 'items must be an array');
            items = b.items.slice(0, MAX_ITEMS);
          }
          items = items.map(i => ({ drug_name: typeof i?.drug_name === 'string' ? i.drug_name.trim().slice(0, 256) : '',
            dose: typeof i?.dose === 'string' ? i.dose.trim().slice(0, 128) : '',
            confidence: Number.isFinite(Number(i?.confidence)) ? Number(i.confidence) : 0 })).filter(i => i.drug_name);
          const order = await one(`INSERT INTO app.orders(prescription_id,user_id,pharmacy_id,items_json,status,currency)
            VALUES($1,$2,$3,$4,'sent','EGP') RETURNING *`, [rxId, me, pharmacyId, JSON.stringify(items)]);
          await db.query("UPDATE app.prescriptions SET pharmacy_id=$2, status='sent' WHERE id=$1", [rxId, pharmacyId]);
          result = { order_id: order.id, order: toDoc(order) };
          status = 201; break;
        }
        case 'GET /v2/rx/orders/{orderId}': {
          const { my_role, ...order } = await orderFor(p.orderId);
          result = { ...toDoc(order), my_role };
          break;
        }
        case 'PATCH /v2/rx/orders/{orderId}': {
          // Patient accepts or rejects (OrderTracking.tsx). Pharmacy progress statuses are a follow-up.
          const b = body(['status']);
          if (!['confirmed', 'cancelled'].includes(b.status)) fail(400, 'Invalid order status');
          const order = await orderFor(p.orderId, true);
          if (order.my_role !== 'user') fail(403, 'Only the patient can accept or cancel this order');
          if (b.status === 'confirmed' && order.status !== 'quoted') fail(409, 'Order has no quote to accept');
          if (b.status === 'cancelled' && ['delivered', 'cancelled'].includes(order.status)) fail(409, 'Order can no longer be cancelled');
          result = toDoc(await one('UPDATE app.orders SET status=$2 WHERE id=$1 RETURNING *', [order.id, b.status]));
          break;
        }
        case 'GET /v2/rx/orders/{orderId}/quotes': {
          const order = await orderFor(p.orderId);
          result = (await all('SELECT * FROM app.order_quotes WHERE order_id=$1 ORDER BY version DESC LIMIT $2', [order.id, limit(20, 50)])).map(r => toDoc(r));
          break;
        }
        case 'POST /v2/rx/orders/{orderId}/quotes': {
          // Port of functions/pharmacy-update-quote (without the Appwrite Messaging push).
          const b = body(['quoted_items', 'total_price', 'notes', 'currency', 'pharmacy_id']);
          const order = await orderFor(p.orderId, true); // row lock serialises versions
          if (order.my_role !== 'pharmacy') fail(403, 'Only the assigned pharmacy can quote this order');
          if (b.pharmacy_id !== undefined && b.pharmacy_id !== order.pharmacy_id) fail(403, 'pharmacy_id does not match order');
          if (LOCKED.has(order.status)) fail(409, 'Quote locked after confirmation');
          if (!Array.isArray(b.quoted_items) || !b.quoted_items.length || b.quoted_items.length > MAX_ITEMS) fail(400, 'quoted_items must have 1-50 items');
          const allowedItem = ['drug_name', 'dose', 'frequency', 'duration', 'quantity', 'price', 'alternative_of', 'reason', 'confidence'];
          const quoted = b.quoted_items.map(i => {
            if (!i || typeof i !== 'object' || Array.isArray(i) || Object.keys(i).some(k => !allowedItem.includes(k))) fail(400, 'Invalid quoted item');
            const out = { drug_name: text(i.drug_name, 256) };
            for (const k of ['dose', 'frequency', 'duration', 'alternative_of', 'reason']) if (i[k] !== undefined) out[k] = text(i[k], 512, { empty: true });
            for (const k of ['quantity', 'price']) if (i[k] !== undefined) out[k] = num(i[k], { min: 0 });
            if (i.confidence !== undefined) out.confidence = num(i.confidence);
            return out;
          });
          const total = num(b.total_price, { min: 0 });
          const notes = text(b.notes ?? '', 4000, { empty: true });
          const currency = text(b.currency ?? 'EGP', 8);
          const prior = await one('SELECT max(version) AS v FROM app.order_quotes WHERE order_id=$1', [order.id]);
          const version = Number(prior?.v || 0) + 1;
          await db.query("UPDATE app.order_quotes SET status='superseded' WHERE order_id=$1 AND status IN ('active','sent')", [order.id]);
          const quote = await one(`INSERT INTO app.order_quotes(order_id,pharmacy_id,quoted_items_json,total_price,notes,status,version,currency)
            VALUES($1,$2,$3,$4,$5,'sent',$6,$7) RETURNING *`, [order.id, order.pharmacy_id, JSON.stringify(quoted), total, notes, version, currency]);
          await db.query("UPDATE app.orders SET status='quoted', current_quote_id=$2, quote_price=$3, currency=$4 WHERE id=$1", [order.id, quote.id, total, currency]);
          await db.query(`INSERT INTO app.order_messages(order_id,sender_id,sender_role,message,attachments) VALUES($1,$2,'system',$3,'[]')`,
            [order.id, me, `Pharmacy sent quote v${version}: ${total} ${currency}${notes ? ` — ${notes}` : ''}`.slice(0, 4000)]);
          result = { quote_id: quote.id, version, order_id: order.id, quote: toDoc(quote) };
          status = 201; break;
        }
        case 'GET /v2/rx/orders/{orderId}/messages': {
          const order = await orderFor(p.orderId);
          result = (await all('SELECT * FROM app.order_messages WHERE order_id=$1 ORDER BY "timestamp", id LIMIT $2', [order.id, limit(100, 200)])).map(r => toDoc(r));
          break;
        }
        case 'POST /v2/rx/orders/{orderId}/messages': {
          const b = body(['message', 'attachments']);
          const order = await orderFor(p.orderId);
          if (!order.my_role) fail(403, 'You are not part of this order');
          const message = text(b.message ?? '', 4000, { empty: true });
          // Attachments are Appwrite Storage file ids today; ownership cannot be checked here until Storage moves (item 4).
          if (b.attachments !== undefined && (!Array.isArray(b.attachments) || b.attachments.length)) fail(400, 'Attachments are not supported on the AWS backend yet');
          if (!message) fail(400, 'Message is empty');
          const row = await one(`INSERT INTO app.order_messages(order_id,sender_id,sender_role,message,attachments) VALUES($1,$2,$3,$4,'[]') RETURNING *`,
            [order.id, me, order.my_role, message]);
          result = { message_id: row.id, sender_role: row.sender_role, message: toDoc(row) };
          status = 201; break;
        }
        default: fail(404, 'Route not found');
      }
      return response(status, { data: result });
    });
  } catch (error) {
    const status = error.status ?? ({ '42501': 403, '23505': 409, '23503': 400, '23514': 400, '22P02': 400, '40001': 409 }[error.code] ?? 500);
    if (status === 500) console.error(JSON.stringify({ msg: 'phase2-api error', route: event.routeKey, code: error.code ?? null }));
    return response(status, { error: error.status ? error.message : ({ 403: 'Access denied', 409: 'Conflict', 400: 'Invalid request' }[status] ?? 'Request failed') });
  }
};

export const ROUTES = Object.freeze([
  'DELETE /v2/account', 'GET /v2/profiles/me', 'PUT /v2/profiles/me', 'GET /v2/trust/me', 'GET /v2/access/me',
  'POST /v2/contributions', 'GET /v2/contributions/mine', 'GET /v2/contributions/{id}',
  'POST /v2/rx/uploads/presign', 'POST /v2/rx/prescriptions',
  'GET /v2/rx/prescriptions', 'GET /v2/rx/prescriptions/{id}', 'POST /v2/rx/prescriptions/{id}/items',
  'PATCH /v2/rx/prescription-items/{itemId}', 'DELETE /v2/rx/prescription-items/{itemId}',
  'GET /v2/rx/consents', 'PUT /v2/rx/consents', 'DELETE /v2/rx/consents',
  'GET /v2/rx/pharmacies', 'GET /v2/rx/orders', 'POST /v2/rx/orders', 'GET /v2/rx/orders/{orderId}', 'PATCH /v2/rx/orders/{orderId}',
  'GET /v2/rx/orders/{orderId}/quotes', 'POST /v2/rx/orders/{orderId}/quotes',
  'GET /v2/rx/orders/{orderId}/messages', 'POST /v2/rx/orders/{orderId}/messages',
  'POST /v2/company-claims', 'POST /v2/company-claims/proofs/presign', 'GET /v2/company-claims',
  'GET /v2/company-claims/mine', 'GET /v2/company-claims/{claimId}/proof', 'PATCH /v2/company-claims/{claimId}',
]);

