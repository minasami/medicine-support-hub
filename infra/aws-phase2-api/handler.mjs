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
const BUYER_TYPES = ['pharmacy', 'warehouse'];
const SUPPLIER_ORDER_STATUSES = ['placed', 'confirmed', 'preparing', 'ready', 'delivered', 'cancelled'];
// What a supplier may move an order to next. A buyer may only cancel, and only before the supplier starts preparing.
const SUPPLIER_TRANSITIONS = {
  placed: ['confirmed', 'cancelled'],
  confirmed: ['preparing', 'cancelled'],
  preparing: ['ready', 'cancelled'],
  ready: ['delivered', 'cancelled'],
  delivered: [],
  cancelled: [],
};
const BUYER_CANCELLABLE = ['placed', 'confirmed'];
const slugify = value => String(value ?? '').normalize('NFKD').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120);
const slugOf = value => {
  const slug = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!/^[a-z0-9][a-z0-9-]{0,119}$/.test(slug)) throw Object.assign(new Error('Invalid company slug'), { status: 400 });
  return slug;
};
const iso = v => (v instanceof Date ? v.toISOString() : v == null ? v : new Date(v).toISOString());
// The buyer's own free-form record (street address, map pin, consent) lives in `extra`, which toDoc strips
// from every table by default. A buyer is the one place where that column is the caller's own data, so it
// is put back explicitly rather than exposing `extra` from every other table.
export const buyerDoc = (row) => {
  const doc = toDoc(row);
  if (doc && row && row.extra !== undefined) doc.extra = row.extra;
  return doc;
};

export const toDoc = (row, idKey = 'id') => {
  if (!row) return row;
  const doc = { $id: row[idKey], $createdAt: iso(row.created_at), $updatedAt: iso(row.updated_at) };
  for (const [k, v] of Object.entries(row)) if (!ROW_META.has(k)) doc[k] = k === 'timestamp' ? iso(v) : v;
  return doc;
};

// app.affiliate_settings is numeric columns all the way down, and pg hands numeric back as a string. The two
// screens multiply and compare these values, so the handler converts them once, here, instead of trusting every
// consumer to remember which fields arrive as text.
const settingsNumbers = row => (row ? { ...row,
  supplier_rate: Number(row.supplier_rate), employer_rate: Number(row.employer_rate),
  supplier_months: Number(row.supplier_months), employer_months: Number(row.employer_months),
  supplier_cap_egp: Number(row.supplier_cap_egp), employer_cap_egp: Number(row.employer_cap_egp),
  attribution_days_supplier: Number(row.attribution_days_supplier),
  attribution_days_employer: Number(row.attribution_days_employer),
  hold_days: Number(row.hold_days), min_payout_egp: Number(row.min_payout_egp),
  activation_bonus_egp: Number(row.activation_bonus_egp),
  activation_min_order_egp: Number(row.activation_min_order_egp),
  review_threshold_egp: Number(row.review_threshold_egp),
  review_referrals_per_month: Number(row.review_referrals_per_month) } : null);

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
      // Company-claim proof documents are the same kind of object as prescription photos: once the claim row goes, nothing
      // points at the file. Optional so an eraser without it (the tests' stub) still works.
      step = 'proofs'; const proofs = erase.deleteProofs ? await erase.deleteProofs(subject) : 0;
      step = 'data'; const summary = await withSubject(pool, event, async db => (await db.query('SELECT app.delete_my_data() AS summary')).rows[0].summary);
      return response(200, { data: { deleted: true, images, proofs, summary } });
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
      const uuidValue = (value, what = 'id') => {
        if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) fail(400, `Invalid ${what}`);
        return value;
      };
      // The wrapper functions resolve the caller from the verified token identity and set the actor
      // themselves, then enforce the admin rule in the database. The API never sends a user id.
      const callerIdentity = () => {
        // identityFromEvent answers { provider, subject } (plus the email and name when the token carries them).
        // Reading authProvider/authSubject here yielded undefined twice, so the admin wrapper functions received
        // (null, null), found no actor, and answered 42501 - the employer screen 403d for every administrator.
        const identity = identityFromEvent(event);
        return [identity.provider, identity.subject];
      };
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
          // Approving a claim is what makes someone the supplier's verified representative, so a company that is not
          // on MedS Hub yet can still be onboarded: the claim creates its supplier profile and the rep row here.
          if (row.status === 'approved') {
            const slug = row.company_slug && /^[a-z0-9][a-z0-9-]{0,119}$/.test(row.company_slug)
              ? row.company_slug
              : slugify(row.proposed_company_name || row.company_name);
            // The approval itself must not fail because the supplier tables are not deployed yet (migration 010 is newer
            // than 009). Ask first: a failed statement would poison the transaction the approval is committing in.
            const supplierTables = slug && (await one(`SELECT to_regclass('app.supplier_profiles') IS NOT NULL
              AND to_regclass('app.supplier_representatives') IS NOT NULL AS ok`)).ok;
            if (supplierTables) {
              const name = (row.proposed_company_name || row.company_name || slug).slice(0, 200);
              try {
                await db.query(`INSERT INTO app.supplier_profiles(company_slug, company_name, is_orderable)
                    VALUES($1,$2,false) ON CONFLICT (company_slug) DO UPDATE SET company_name=EXCLUDED.company_name`,
                  [slug, name]);
                await db.query(`INSERT INTO app.supplier_representatives(user_id, company_slug, status, claim_id)
                    VALUES($1,$2,'verified',$3) ON CONFLICT (user_id, company_slug) DO UPDATE SET status='verified', claim_id=EXCLUDED.claim_id`,
                  [row.user_id, slug, row.id]);
              } catch (error) {
                console.error(JSON.stringify({ msg: 'supplier onboarding from approved claim did not run', claim: row.id, code: error.code ?? null }));
              }
            }
          }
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
        // ------------------------------------------------------------ B2B supplier ordering (automatic 2% commission)
        // A buyer is a user with a verified app.b2b_buyers row; a supplier is a user with a verified
        // app.supplier_representatives row. Every check below is repeated by RLS underneath.
        case 'GET /v2/b2b/me': {
          const buyer = await one(`SELECT * FROM app.b2b_buyers WHERE user_id=$1`, [me]);
          const roles = await all(`SELECT r.company_slug, r.status, p.company_name, p.is_orderable, p.commission_rate
            FROM app.supplier_representatives r JOIN app.supplier_profiles p ON p.company_slug = r.company_slug
            WHERE r.user_id=$1 AND r.status='verified' ORDER BY p.company_name, r.company_slug`, [me]);
          const admin = !!(await one(`SELECT app.is_b2b_admin() AS ok`)).ok;
          result = { buyer: buyerDoc(buyer) ?? null, supplier_roles: roles, is_admin: admin };
          break;
        }
        case 'POST /v2/b2b/buyers': {
          const b = body(['buyer_type', 'org_name', 'licence_number', 'city', 'phone', 'address', 'map_pin', 'consent_version']);
          const buyerType = text(b.buyer_type, 20);
          if (!BUYER_TYPES.includes(buyerType)) fail(400, 'buyer_type must be pharmacy or warehouse');
          const fields = [text(b.org_name, 200), text(b.licence_number ?? '', 60, { empty: true }),
            text(b.city ?? '', 120, { empty: true }), text(b.phone ?? '', 40, { empty: true })];
          // Street address and map pin are optional and kept in the free `extra` column: no schema change, and a
          // buyer who sends neither registers exactly as before.
          const address = text(b.address ?? '', 300, { empty: true });
          let mapPin = null;
          if (b.map_pin !== undefined && b.map_pin !== null) {
            if (typeof b.map_pin !== 'object' || Array.isArray(b.map_pin)) fail(400, 'map_pin must be an object');
            const lat = Number(b.map_pin.lat), lng = Number(b.map_pin.lng);
            if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180)
              fail(400, 'map_pin must be {lat, lng} in degrees');
            mapPin = { lat, lng };
          }
          // The consent checkbox on the form is only a gate unless its version and the moment it was given are
          // recorded: the timestamp is taken here, on the server, so a client clock cannot backdate it.
          const consentVersion = text(b.consent_version ?? '', 40, { empty: true });
          const extra = JSON.stringify({
            address,
            map_pin: mapPin,
            consent: consentVersion ? { version: consentVersion, at: new Date().toISOString() } : null,
          });
          const existing = await one(`SELECT status FROM app.b2b_buyers WHERE user_id=$1`, [me]);
          if (existing?.status === 'verified') fail(409, 'This account is already a verified buyer');
          result = buyerDoc(existing
            ? await one(`UPDATE app.b2b_buyers SET buyer_type=$2, org_name=$3, licence_number=$4, city=$5, phone=$6, extra=$7::jsonb, status='pending'
                WHERE user_id=$1 RETURNING *`, [me, buyerType, ...fields, extra])
            : await one(`INSERT INTO app.b2b_buyers(user_id,buyer_type,org_name,licence_number,city,phone,extra)
                VALUES($1,$2,$3,$4,$5,$6,$7::jsonb) RETURNING *`, [me, buyerType, ...fields, extra]));
          status = 201; break;
        }
        case 'PATCH /v2/b2b/buyers/{buyerId}': {
          if (!(await one(`SELECT app.is_b2b_admin() AS ok`)).ok) fail(403, 'Admins only');
          const b = body(['status', 'note']);
          if (!['verified', 'rejected', 'pending'].includes(b.status)) fail(400, 'status must be verified, rejected or pending');
          // The decision is written onto the buyer record itself: who decided, when (server clock), and why.
          // A rejection with no reason recorded is a decision nobody can explain to the pharmacy later.
          const note = text(b.note ?? '', 500, { empty: true });
          const review = JSON.stringify({ status: b.status, note, at: new Date().toISOString(), by: me });
          const row = await one(`UPDATE app.b2b_buyers SET status=$2, reviewed_by=$3, reviewed_at=now(),
              extra = COALESCE(extra, '{}'::jsonb) || jsonb_build_object('review', $4::jsonb)
              WHERE id=$1 RETURNING *`,
            [docId(p.buyerId, 'buyer id'), b.status, me, review]);
          if (!row) fail(404, 'Buyer not found');
          result = buyerDoc(row); break;
        }
        case 'GET /v2/b2b/suppliers':
          result = (await all(`SELECT company_slug, company_name FROM app.supplier_profiles WHERE is_orderable
            ORDER BY company_name, company_slug LIMIT $1`, [limit(50, 200)]))
            .map(r => ({ $id: r.company_slug, company_slug: r.company_slug, company_name: r.company_name }));
          break;
        case 'POST /v2/b2b/suppliers': {
          if (!(await one(`SELECT app.is_b2b_admin() AS ok`)).ok) fail(403, 'Admins only');
          const b = body(['company_slug', 'company_name', 'commission_rate', 'is_orderable']);
          const slug = slugify(b.company_slug ?? b.company_name);
          if (!slug) fail(400, 'A company name or slug is required');
          const rate = b.commission_rate === undefined ? 0.02 : num(b.commission_rate, { min: 0 });
          if (rate > 0.5) fail(400, 'commission_rate must be 50% or less');
          const profile = toDoc(await one(`INSERT INTO app.supplier_profiles(company_slug,company_name,commission_rate,is_orderable)
            VALUES($1,$2,$3,$4)
            ON CONFLICT (company_slug) DO UPDATE SET company_name=EXCLUDED.company_name,
              commission_rate=EXCLUDED.commission_rate, is_orderable=EXCLUDED.is_orderable RETURNING *`,
            [slug, text(b.company_name ?? slug, 200), rate, b.is_orderable !== false]), 'company_slug');
          // A rate typed on this screen is that supplier's commission rule. Writing it through the audited
          // function keeps one source of truth: the commissions screen and this form can never disagree.
          // The function's third argument is the rule mode ('custom', 'waived' or 'inherit'), not a boolean.
          // It took a boolean before migration 017; passing `true` stopped matching any signature and every
          // add-supplier call answered 500. A rate typed here is a custom rule.
          await one(`SELECT app.set_commission_rule('supplier',$1,'custom','percentage',$2,NULL,NULL,NULL,NULL,now(),$3)`,
            [slug, rate, 'Set from the supplier screen']);
          result = profile;
          status = 201; break;
        }
        case 'GET /v2/b2b/suppliers/{slug}/products': {
          const slug = slugOf(p.slug);
          // scope=manage is the representative's own price list, inactive items included.
          const manage = event.queryStringParameters?.scope === 'manage';
          if (manage && !(await one(`SELECT app.is_supplier_rep($1) AS ok`, [slug])).ok)
            fail(403, 'Only a verified representative of this company can see its full price list');
          result = (await all(`SELECT id,name,unit,pack_size,price_egp,is_active FROM app.supplier_products
            WHERE company_slug=$1${manage ? '' : ' AND is_active'} ORDER BY name, id LIMIT $2`,
            [slug, limit(200, 500)])).map(r => toDoc(r));
          break;
        }
        case 'POST /v2/b2b/supplier/products': {
          const b = body(['company_slug', 'name', 'unit', 'pack_size', 'price_egp']);
          const slug = slugOf(b.company_slug);
          if (!(await one(`SELECT app.is_supplier_rep($1) AS ok`, [slug])).ok)
            fail(403, 'Only a verified representative of this company can add products');
          const price = num(b.price_egp, { min: 0 });
          if (price > 10000000) fail(400, 'Price is too large');
          result = toDoc(await one(`INSERT INTO app.supplier_products(company_slug,name,unit,pack_size,price_egp,created_by)
            VALUES($1,$2,$3,$4,$5,$6) RETURNING *`, [slug, text(b.name, 200),
            text(b.unit ?? '', 40, { empty: true }), text(b.pack_size ?? '', 40, { empty: true }), price, me]));
          status = 201; break;
        }
        case 'PATCH /v2/b2b/supplier/products/{productId}': {
          const b = body(['name', 'unit', 'pack_size', 'price_egp', 'is_active']);
          const id = docId(p.productId, 'product id');
          const product = await one(`SELECT company_slug FROM app.supplier_products WHERE id=$1`, [id]);
          if (!product) fail(404, 'Product not found');
          if (!(await one(`SELECT app.is_supplier_rep($1) AS ok`, [product.company_slug])).ok)
            fail(403, 'Only a verified representative of this company can edit products');
          const price = b.price_egp === undefined ? null : num(b.price_egp, { min: 0 });
          if (price !== null && price > 10000000) fail(400, 'Price is too large');
          result = toDoc(await one(`UPDATE app.supplier_products SET name=COALESCE($2,name), unit=COALESCE($3,unit),
              pack_size=COALESCE($4,pack_size), price_egp=COALESCE($5,price_egp), is_active=COALESCE($6,is_active)
            WHERE id=$1 RETURNING *`, [id, text(b.name, 200, { optional: true }) ?? null,
            text(b.unit, 40, { optional: true, empty: true }) ?? null, text(b.pack_size, 40, { optional: true, empty: true }) ?? null,
            price, b.is_active === undefined ? null : b.is_active === true]));
          break;
        }
        case 'POST /v2/b2b/orders': {
          const b = body(['company_slug', 'items', 'note']);
          const buyer = await one(`SELECT buyer_type, org_name, status FROM app.b2b_buyers WHERE user_id=$1`, [me]);
          if (!buyer) fail(403, 'Register your pharmacy or warehouse before ordering');
          if (buyer.status !== 'verified') fail(403, 'Your pharmacy or warehouse registration is still being reviewed');
          const slug = slugOf(b.company_slug);
          const supplier = await one(`SELECT 1 AS ok FROM app.supplier_profiles WHERE company_slug=$1 AND is_orderable`, [slug]);
          if (!supplier) fail(404, 'That supplier is not taking orders on MedS Hub yet');
          if (!Array.isArray(b.items) || !b.items.length || b.items.length > MAX_ITEMS) fail(400, `items must have 1-${MAX_ITEMS} lines`);
          const wanted = new Map();
          for (const line of b.items) {
            if (!line || typeof line !== 'object' || Array.isArray(line) || Object.keys(line).some(k => !['product_id', 'quantity'].includes(k)))
              fail(400, 'Invalid order line');
            const id = docId(line.product_id, 'product id');
            const quantity = num(line.quantity, { min: 1 });
            if (!Number.isInteger(quantity) || quantity > 100000) fail(400, 'Quantity must be a whole number up to 100000');
            wanted.set(id, (wanted.get(id) ?? 0) + quantity);
          }
          const ids = [...wanted.keys()];
          const products = await all(`SELECT id,name,unit,pack_size,price_egp FROM app.supplier_products
            WHERE id = ANY($1::text[]) AND company_slug=$2 AND is_active`, [ids, slug]);
          if (products.length !== ids.length) fail(400, 'One of the products is no longer available from this supplier');
          // Money is summed in piasters so no float rounding ever reaches the stored total.
          let subtotalPiasters = 0;
          const lines = products.map(product => {
            const quantity = wanted.get(product.id);
            const unitPiasters = Math.round(Number(product.price_egp) * 100);
            const linePiasters = unitPiasters * quantity;
            subtotalPiasters += linePiasters;
            return { product_id: product.id, name: product.name, unit: product.unit, pack_size: product.pack_size,
              unit_price_egp: unitPiasters / 100, quantity, line_total_egp: linePiasters / 100 };
          });
          const noteText = text(b.note ?? '', 2000, { empty: true });
          // A retried submit must never become a second order: the buyer presses Place order, the response is lost,
          // they press again, and the supplier would ship twice and the ledger would count 2% twice. Lines are sorted so
          // the same basket always fingerprints the same way, and one transaction-scoped advisory lock serialises
          // two identical submits that arrive at the same moment.
          const itemsJson = JSON.stringify(lines.slice().sort((a, b) => (a.product_id < b.product_id ? -1 : 1)));
          await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',
            [`${me}|${slug}|${itemsJson}|${noteText}`]);
          const twin = await one(`SELECT * FROM app.supplier_orders
            WHERE buyer_user_id=$1 AND company_slug=$2 AND items_json=$3::jsonb AND note=$4
              AND status <> 'cancelled' AND created_at > now() - interval '10 minutes'
            ORDER BY created_at DESC LIMIT 1`, [me, slug, itemsJson, noteText]);
          if (twin) { result = toDoc(twin); status = 200; break; }
          // No commission is sent from here. The BEFORE INSERT trigger stamps the rule that applied and the
          // amount it produced, so the API role cannot name its own commission on any order.
          const order = await one(`INSERT INTO app.supplier_orders(company_slug,buyer_user_id,buyer_type,buyer_org_name,
              items_json,subtotal_egp,note)
            VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [slug, me, buyer.buyer_type, buyer.org_name,
            itemsJson, subtotalPiasters / 100, noteText]);
          await db.query(`INSERT INTO app.supplier_order_events(order_id,actor_id,actor_role,from_status,to_status)
            VALUES($1,$2,'buyer','','placed')`, [order.id, me]);
          result = toDoc(order); status = 201; break;
        }
        case 'GET /v2/b2b/orders': {
          const scope = event.queryStringParameters?.scope ?? 'buyer';
          if (scope === 'buyer') {
            result = (await all(`SELECT * FROM app.supplier_orders WHERE buyer_user_id=$1 ORDER BY created_at DESC, id LIMIT $2`,
              [me, limit(20, 100)])).map(r => toDoc(r));
          } else if (scope === 'supplier') {
            const slug = slugOf(event.queryStringParameters?.company);
            if (!(await one(`SELECT app.is_supplier_rep($1) AS ok`, [slug])).ok)
              fail(403, 'Only a verified representative of this company can see its orders');
            result = (await all(`SELECT * FROM app.supplier_orders WHERE company_slug=$1 ORDER BY created_at DESC, id LIMIT $2`,
              [slug, limit(20, 100)])).map(r => toDoc(r));
          } else fail(400, 'scope must be buyer or supplier');
          break;
        }
        case 'GET /v2/b2b/orders/{orderId}': {
          const order = await one(`SELECT *, app.b2b_order_role(id) AS my_role FROM app.supplier_orders WHERE id=$1`,
            [docId(p.orderId, 'order id')]);
          if (!order) fail(404, 'Order not found');
          const events = await all(`SELECT * FROM app.supplier_order_events WHERE order_id=$1 ORDER BY created_at, id LIMIT 200`, [order.id]);
          result = { ...toDoc(order), events: events.map(r => toDoc(r)) };
          break;
        }
        case 'PATCH /v2/b2b/orders/{orderId}': {
          const b = body(['status', 'note']);
          const next = text(b.status, 20);
          if (!SUPPLIER_ORDER_STATUSES.includes(next)) fail(400, 'Invalid order status');
          // Only a note that was actually sent is written. `b.note ?? ''` turned "no note in this request" into an
          // empty string, and the COALESCE below then wiped the buyer's note on every status change: the supplier
          // pressed Confirm and the delivery instructions disappeared.
          const note = b.note === undefined ? null : text(b.note, 2000, { empty: true });
          const order = await one(`SELECT *, app.b2b_order_role(id) AS my_role FROM app.supplier_orders WHERE id=$1 FOR UPDATE`,
            [docId(p.orderId, 'order id')]);
          if (!order) fail(404, 'Order not found');
          const role = order.my_role;
          if (!role) fail(403, 'You are not part of this order');
          if (role === 'buyer') {
            if (next !== 'cancelled') fail(403, 'Only the supplier can move this order forward');
            if (!BUYER_CANCELLABLE.includes(order.status)) fail(409, 'The supplier has already started this order, contact them to cancel');
          } else if (!(SUPPLIER_TRANSITIONS[order.status] ?? []).includes(next)) {
            fail(409, `An order that is ${order.status} cannot become ${next}`);
          }
          const row = await one(`UPDATE app.supplier_orders SET status=$2, note=COALESCE($3,note) WHERE id=$1 RETURNING *`,
            [order.id, next, note]);
          await db.query(`INSERT INTO app.supplier_order_events(order_id,actor_id,actor_role,from_status,to_status,note)
            VALUES($1,$2,$3,$4,$5,$6)`, [order.id, me, role, order.status, next, note ?? '']);
          result = toDoc(row); break;
        }
        // ------------------------------------------------------------ pharmacy stock and counter sales
        // Every row is scoped by app.is_pharmacy_member(): the caller is a signed-in member of that pharmacy,
        // and RLS refuses anything else. Nothing here can verify a pharmacy.
        case 'GET /v2/pharmacy/mine': {
          result = (await all(`SELECT p.id, p.name, p.address, p.is_active, p.created_at
              FROM app.pharmacy_members m JOIN app.pharmacies p ON p.id = m.pharmacy_id
              WHERE m.user_id = $1 AND m.status = 'confirmed' ORDER BY p.name`, [me])).map(r => toDoc(r));
          break;
        }
        case 'POST /v2/pharmacy': {
          const b = body(['name', 'address']);
          const name = text(b.name, 200);
          const address = b.address === undefined || b.address === null || b.address === '' ? null : text(b.address, 400);
          // One definer function creates the pharmacy and the caller's own confirmed membership together.
          // The runtime has no INSERT on pharmacies or memberships, so it cannot add anyone to an existing one.
          try {
            result = toDoc(await one('SELECT * FROM app.create_pharmacy($1,$2)', [name, address])); status = 201;
          } catch (error) {
            const mapped = { '42501': 403, '22023': 400 }[error.code];
            if (mapped) fail(mapped, error.message);
            throw error;
          }
          break;
        }
        case 'GET /v2/pharmacy/{pharmacyId}/stock': {
          const pharmacyId = docId(p.pharmacyId, 'pharmacy id');
          result = (await all(`SELECT * FROM app.pharmacy_stock WHERE pharmacy_id=$1 ORDER BY name LIMIT $2`,
            [pharmacyId, limit(200, 500)])).map(r => toDoc(r));
          break;
        }
        case 'POST /v2/pharmacy/{pharmacyId}/stock': {
          const pharmacyId = docId(p.pharmacyId, 'pharmacy id');
          const b = body(['barcode', 'catalog_id', 'name', 'unit', 'quantity', 'cost_price_egp', 'sale_price_egp']);
          const barcode = b.barcode === undefined || b.barcode === null || b.barcode === '' ? null : text(b.barcode, 64);
          const name = text(b.name, 200);
          const unit = b.unit === undefined || b.unit === null ? '' : text(b.unit, 40, { empty: true });
          const quantity = num(b.quantity, { min: 0 });
          const cost = b.cost_price_egp === undefined || b.cost_price_egp === null ? null : num(b.cost_price_egp, { min: 0 });
          const price = b.sale_price_egp === undefined || b.sale_price_egp === null ? null : num(b.sale_price_egp, { min: 0 });
          let catalogId = b.catalog_id === undefined || b.catalog_id === null || b.catalog_id === '' ? null : text(b.catalog_id, 64);
          // The catalog id is what links stock to a medicine, and it is what program
          // availability counts. A pharmacy scanning a box sends a barcode and a name, so
          // resolve the id here rather than leaving the row unlinked. Barcode first (exact),
          // then an exact name that matches one catalog row only; anything ambiguous stays
          // null on purpose, because a wrong id would put the wrong medicine on a refill.
          if (!catalogId && barcode) {
            catalogId = (await one('SELECT app.catalog_id_for_barcode($1) AS id', [barcode]))?.id ?? null;
          }
          if (!catalogId) {
            catalogId = (await one('SELECT app.catalog_id_for_name($1) AS id', [name]))?.id ?? null;
          }
          // Scanning the same box again adds to the quantity instead of creating a second row.
          const row = barcode
            ? await one(`INSERT INTO app.pharmacy_stock(pharmacy_id,barcode,catalog_id,name,unit,quantity,cost_price_egp,sale_price_egp,updated_by)
                VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
                ON CONFLICT (pharmacy_id,barcode) WHERE barcode IS NOT NULL
                DO UPDATE SET quantity = app.pharmacy_stock.quantity + EXCLUDED.quantity,
                  name = EXCLUDED.name, unit = EXCLUDED.unit,
                  catalog_id = COALESCE(EXCLUDED.catalog_id, app.pharmacy_stock.catalog_id),
                  cost_price_egp = COALESCE(EXCLUDED.cost_price_egp, app.pharmacy_stock.cost_price_egp),
                  sale_price_egp = COALESCE(EXCLUDED.sale_price_egp, app.pharmacy_stock.sale_price_egp),
                  updated_by = EXCLUDED.updated_by
                RETURNING *`, [pharmacyId, barcode, catalogId, name, unit, quantity, cost, price, me])
            : await one(`INSERT INTO app.pharmacy_stock(pharmacy_id,catalog_id,name,unit,quantity,cost_price_egp,sale_price_egp,updated_by)
                VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`, [pharmacyId, catalogId, name, unit, quantity, cost, price, me]);
          if (!row) fail(403, 'Not your pharmacy');
          result = toDoc(row); status = 201; break;
        }
        case 'GET /v2/pharmacy/{pharmacyId}/sales': {
          const pharmacyId = docId(p.pharmacyId, 'pharmacy id');
          const rows = await all(`SELECT * FROM app.pharmacy_sales WHERE pharmacy_id=$1 ORDER BY created_at DESC LIMIT $2`,
            [pharmacyId, limit(100, 500)]);
          const items = rows.length
            ? await all(`SELECT * FROM app.pharmacy_sale_items WHERE sale_id = ANY($1::app.doc_id[])`, [rows.map(r => r.id)])
            : [];
          result = rows.map(r => ({ ...toDoc(r), items: items.filter(i => i.sale_id === r.id).map(toDoc) }));
          break;
        }
        case 'POST /v2/pharmacy/{pharmacyId}/sales': {
          const pharmacyId = docId(p.pharmacyId, 'pharmacy id');
          const b = body(['items', 'payment_method', 'note']);
          if (!Array.isArray(b.items) || b.items.length === 0) fail(400, 'A sale needs at least one item');
          const payment = b.payment_method === undefined || b.payment_method === null || b.payment_method === ''
            ? 'cash' : String(b.payment_method);
          if (!['cash', 'other'].includes(payment)) fail(400, 'payment_method must be cash or other');
          const note = b.note === undefined || b.note === null || b.note === '' ? null : text(b.note, 500);
          // Decrement first, then write the sale with its final total: the sale row is never updated after
          // the fact, so the runtime needs no UPDATE grant on it. Any failure rolls the whole sale back.
          let total = 0; const lines = [];
          for (const raw of b.items.slice(0, MAX_ITEMS)) {
            const stockId = docId(raw?.stock_id, 'stock id');
            const qty = num(raw?.quantity, { min: 0.01 });
            // The guarded decrement is the authorization as well: a row the caller cannot see cannot be decremented.
            const row = await one(`UPDATE app.pharmacy_stock SET quantity = quantity - $3, updated_by = $4
                WHERE id=$1 AND pharmacy_id=$2 AND quantity >= $3 RETURNING id,name,sale_price_egp`, [stockId, pharmacyId, qty, me]);
            if (!row) fail(409, 'Not enough stock for one of the items');
            const unitPrice = raw?.unit_price_egp === undefined || raw?.unit_price_egp === null
              ? Number(row.sale_price_egp ?? 0) : num(raw.unit_price_egp, { min: 0 });
            const lineTotal = Math.round(unitPrice * qty * 100) / 100;
            total += lineTotal;
            lines.push({ stock_id: row.id, name: row.name, quantity: qty, unit_price_egp: unitPrice, line_total_egp: lineTotal });
          }
          total = Math.round(total * 100) / 100;
          const sale = await one(`INSERT INTO app.pharmacy_sales(pharmacy_id,sold_by,total_egp,payment_method,note)
            VALUES($1,$2,$3,$4,$5) RETURNING *`, [pharmacyId, me, total, payment, note]);
          if (!sale) fail(403, 'Not your pharmacy');
          for (const line of lines) {
            await db.query(`INSERT INTO app.pharmacy_sale_items(sale_id,stock_id,name,quantity,unit_price_egp,line_total_egp)
              VALUES($1,$2,$3,$4,$5,$6)`, [sale.id, line.stock_id, line.name, line.quantity, line.unit_price_egp, line.line_total_egp]);
          }
          result = { sale: toDoc(sale), items: lines }; status = 201; break;
        }
        // ------------------------------------------------------------ employer onboarding (admin screen)
        // Both routes call the database functions that own the rules: an active platform employer_admin is
        // required, self-enrolment is refused, and the recruiter must already be an existing active user.
        case 'GET /v2/admin/employers': {
          result = (await one('SELECT core.admin_employer_overview_api($1,$2) AS data', callerIdentity())).data;
          break;
        }
        case 'POST /v2/admin/employers/onboard': {
          const b = body(['company_id', 'recruiter_user_id', 'company_name', 'approval_reference']);
          const company = uuidValue(b.company_id, 'company id');
          const recruiter = uuidValue(b.recruiter_user_id, 'recruiter user id');
          const name = b.company_name === undefined || b.company_name === null || b.company_name === '' ? null : text(b.company_name, 200);
          const reference = text(b.approval_reference, 120);
          if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{2,119}$/.test(reference)) fail(400, 'Approval reference must be 3-120 characters: letters, digits, dot, underscore, colon, slash or dash');
          try {
            result = (await one('SELECT core.admin_onboard_employer_api($1,$2,$3::uuid,$4::uuid,$5,$6) AS data',
              [...callerIdentity(), company, recruiter, name, reference])).data;
          } catch (error) {
            // The function's own messages are the useful ones here ("Recruiter must be an existing active shared
            // user", "Self-enrolment is not allowed"): the administrator sees them as they are.
            const status = { '42501': 403, '22023': 400 }[error.code];
            if (status) fail(status, error.message);
            throw error;
          }
          break;
        }
        // ------------------------------------------------------------ employer self-serve start
        // A signed-in person names their own company. Every rule lives in the database function: an active
        // signed-in user, a 2-200 character name, at most three employer companies, and one company already
        // pending verification is handed back instead of creating a second one. The company lands as 'pending',
        // so it reaches no patient until an administrator verifies it (POST /v2/admin/employers/onboard).
        case 'POST /v2/employer/companies': {
          // The employer desk posts { name } (apps/web/src/lib/pharmalink/employer-aws.ts).
          const b = body(['name']);
          const name = text(b.name, 200);
          try {
            result = (await one('SELECT core.employer_self_start_api($1,$2,$3) AS data', [...callerIdentity(), name])).data;
          } catch (error) {
            // The function's own messages are the useful ones ("Company name must be 2-200 characters",
            // "This account already represents three employer companies"): show them as they are.
            const status = { '42501': 403, '22023': 400 }[error.code];
            if (status) fail(status, error.message);
            throw error;
          }
          if (result?.created === false) status = 200; else status = 201;
          break;
        }
        // The administrator's click on the same queue: pending -> verified, and the company's drafts publish in
        // the same transaction. The function refuses anyone without an active platform employer_admin grant.
        case 'POST /v2/admin/employers/{companyId}/verify': {
          const company = uuidValue(p.companyId, 'company id');
          const b = body(['approval_reference']);
          const reference = text(b.approval_reference, 120);
          try {
            result = (await one('SELECT core.verify_employer_api($1,$2,$3::uuid,$4) AS data',
              [...callerIdentity(), company, reference])).data;
          } catch (error) {
            const status = { '42501': 403, '22023': 400 }[error.code];
            if (status) fail(status, error.message);
            throw error;
          }
          break;
        }
        case 'GET /v2/b2b/admin/overview': {
          if (!(await one(`SELECT app.is_b2b_admin() AS ok`)).ok) fail(403, 'Admins only');
          const pending = await all(`SELECT * FROM app.b2b_buyers WHERE status='pending' ORDER BY created_at DESC LIMIT $1`, [limit(50, 200)]);
          // The same table and the same row shape as the queue: a decision is read from the record it was written
          // to, so this list cannot drift from the queue. Only decided rows, newest decision first.
          const reviewed = await all(`SELECT * FROM app.b2b_buyers WHERE status <> 'pending'
            ORDER BY reviewed_at DESC NULLS LAST, created_at DESC LIMIT $1`, [limit(20, 100)]);
          // Commission is read from the orders themselves, never typed in: this is the pilot's ledger.
          const suppliers = await all(`SELECT p.company_slug, p.company_name, p.is_orderable, p.commission_rate,
              count(o.id) FILTER (WHERE o.status <> 'cancelled')::int AS orders_count,
              COALESCE(sum(o.subtotal_egp) FILTER (WHERE o.status <> 'cancelled'), 0) AS gmv_egp,
              COALESCE(sum(o.commission_egp) FILTER (WHERE o.status <> 'cancelled'), 0) AS commission_egp,
              COALESCE(sum(o.commission_egp) FILTER (WHERE o.status = 'delivered'), 0) AS commission_delivered_egp
            FROM app.supplier_profiles p LEFT JOIN app.supplier_orders o ON o.company_slug = p.company_slug
            GROUP BY 1,2,3,4 ORDER BY p.company_name, p.company_slug`);
          const totals = suppliers.reduce((sum, s) => ({ orders: sum.orders + s.orders_count,
            gmv_egp: sum.gmv_egp + Number(s.gmv_egp), commission_egp: sum.commission_egp + Number(s.commission_egp),
            commission_delivered_egp: sum.commission_delivered_egp + Number(s.commission_delivered_egp) }),
            { orders: 0, gmv_egp: 0, commission_egp: 0, commission_delivered_egp: 0 });
          result = { pending_buyers: pending.map(r => buyerDoc(r)), reviewed_buyers: reviewed.map(r => buyerDoc(r)), suppliers: suppliers.map(r => ({ ...r,
            gmv_egp: Number(r.gmv_egp), commission_egp: Number(r.commission_egp),
            commission_delivered_egp: Number(r.commission_delivered_egp) })), totals };
          break;
        }
        // ------------------------------------------------------------ commission rules (platform admin, phase 1)
        // One rule per seller, plus the platform default as a normal row. The API role can read the rules it is
        // allowed to see (its own, or all of them as a platform admin) and can only write through
        // app.set_commission_rule(), which refuses anyone who is not a platform admin and writes the audit row.
        // Until the delegation layer exists, that means only he can set a rule.
        case 'GET /v2/admin/commissions': {
          if (!(await one(`SELECT app.is_b2b_admin() AS ok`)).ok) fail(403, 'Admins only');
          // Two category defaults plus the last-resort one: a supplier and a pharmacy do not start on the same
          // rate, and he edits each of them here like any seller rule.
          const platformRules = await all(`SELECT * FROM app.commission_rules WHERE seller_type='platform' ORDER BY seller_id`);
          const master = platformRules.find(r => r.seller_id === 'all') ?? null;
          const defaults = {
            supplier: platformRules.find(r => r.seller_id === 'supplier') ?? null,
            pharmacy: platformRules.find(r => r.seller_id === 'pharmacy') ?? null,
          };
          // What each seller would actually be charged right now, resolved by the same function the transaction
          // triggers call: the screen prints this rather than re-deriving it in the browser.
          const resolved = await all(`SELECT s.seller_type, s.seller_id, t.state, t.rule_type AS applied_type,
              t.value AS applied_value, t.min_egp AS applied_min, t.max_egp AS applied_max,
              t.in_trial, t.trial_ends_at, t.default_state, t.rule_source
            FROM (SELECT 'supplier' AS seller_type, company_slug AS seller_id FROM app.supplier_profiles
                  UNION ALL SELECT 'pharmacy', id FROM app.pharmacies) s
            CROSS JOIN LATERAL app.commission_terms(s.seller_type, s.seller_id, now()) t`);
          const applied = new Map(resolved.map(r => [`${r.seller_type}:${r.seller_id}`, r]));
          // Recorded commission comes from the transactions themselves, never from the rule: a rule change must
          // not move a single piaster of history.
          const suppliers = await all(`SELECT p.company_slug AS seller_id, p.company_name AS seller_name, p.is_orderable,
              r.id AS rule_id, r.mode, r.rule_type, r.value, r.min_egp, r.max_egp,
              r.trial_starts_at, r.trial_ends_at, r.effective_from, r.note, r.updated_at,
              COALESCE(o.transactions, 0) AS transactions, COALESCE(o.base_egp, 0) AS base_egp,
              COALESCE(o.commission_egp, 0) AS commission_egp,
              COALESCE(o.commission_delivered_egp, 0) AS commission_delivered_egp
            FROM app.supplier_profiles p
            LEFT JOIN app.commission_rules r ON r.seller_type='supplier' AND r.seller_id = p.company_slug
            LEFT JOIN LATERAL (
              SELECT count(*)::int AS transactions, sum(so.subtotal_egp) AS base_egp,
                     sum(so.commission_egp) AS commission_egp,
                     sum(so.commission_egp) FILTER (WHERE so.status = 'delivered') AS commission_delivered_egp
                FROM app.supplier_orders so WHERE so.company_slug = p.company_slug) o ON true
            ORDER BY p.company_name, p.company_slug`);
          const pharmacies = await all(`SELECT p.id AS seller_id, p.name AS seller_name, p.is_active,
              r.id AS rule_id, r.mode, r.rule_type, r.value, r.min_egp, r.max_egp,
              r.trial_starts_at, r.trial_ends_at, r.effective_from, r.note, r.updated_at,
              COALESCE(s.transactions, 0) AS transactions, COALESCE(s.base_egp, 0) AS base_egp,
              COALESCE(s.commission_egp, 0) AS commission_egp
            FROM app.pharmacies p
            LEFT JOIN app.commission_rules r ON r.seller_type='pharmacy' AND r.seller_id = p.id
            LEFT JOIN LATERAL (
              SELECT count(*)::int AS transactions, sum(ps.total_egp) AS base_egp, sum(ps.commission_egp) AS commission_egp
                FROM app.pharmacy_sales ps WHERE ps.pharmacy_id = p.id) s ON true
            ORDER BY p.name, p.id`);
          const audit = await all(`SELECT a.id, a.rule_id, a.seller_type, a.seller_id, a.action, a.before_json,
              a.after_json, a.actor_id, a.actor_role, a.created_at, app.admin_user_email(a.actor_id) AS actor_email
            FROM app.commission_rule_audit a
            ORDER BY a.created_at DESC, a.id DESC LIMIT 30`);
          const numbers = row => ({ ...row,
            value: row.value === null ? null : Number(row.value),
            min_egp: row.min_egp === null ? null : Number(row.min_egp),
            max_egp: row.max_egp === null ? null : Number(row.max_egp),
            base_egp: Number(row.base_egp ?? 0), commission_egp: Number(row.commission_egp ?? 0),
            commission_delivered_egp: Number(row.commission_delivered_egp ?? 0) });
          const withApplied = (row, type) => {
            const r = applied.get(`${type}:${row.seller_id}`);
            return numbers({ ...row,
              state: r?.state ?? 'none',
              applied_type: r?.applied_type ?? null,
              applied_value: r?.applied_value === null || r?.applied_value === undefined ? null : Number(r.applied_value),
              applied_min: r?.applied_min === null || r?.applied_min === undefined ? null : Number(r.applied_min),
              applied_max: r?.applied_max === null || r?.applied_max === undefined ? null : Number(r.applied_max),
              in_trial: r?.in_trial ?? false,
              trial_ends_at: r?.trial_ends_at ?? null,
              default_state: r?.default_state ?? 'none' });
          };
          result = {
            master: master ? numbers(master) : null,
            defaults: {
              supplier: defaults.supplier ? numbers(defaults.supplier) : null,
              pharmacy: defaults.pharmacy ? numbers(defaults.pharmacy) : null,
            },
            suppliers: suppliers.map(row => withApplied(row, 'supplier')),
            pharmacies: pharmacies.map(row => withApplied(row, 'pharmacy')),
            audit: audit.map(r => ({ id: r.id, rule_id: r.rule_id, seller_type: r.seller_type, seller_id: r.seller_id,
              action: r.action, before: r.before_json, after: r.after_json, actor_id: r.actor_id,
              actor_role: r.actor_role, actor_email: r.actor_email, created_at: r.created_at })),
          };
          break;
        }
        case 'PUT /v2/admin/commissions/{sellerType}/{sellerId}': {
          const sellerType = String(p.sellerType || '');
          if (!['platform', 'supplier', 'pharmacy'].includes(sellerType)) fail(400, 'sellerType must be platform, supplier or pharmacy');
          const sellerId = decodeURIComponent(String(p.sellerId || ''));
          const b = body(['mode', 'rule_type', 'percent', 'amount_egp', 'min_egp', 'max_egp',
            'trial_starts_at', 'trial_ends_at', 'effective_from', 'note']);
          const mode = ['custom', 'waived', 'inherit'].includes(b.mode) ? b.mode : 'custom';
          const ruleType = b.rule_type === 'fixed' ? 'fixed' : 'percentage';
          // A percentage arrives as a percent (2 means 2%) and is stored as the fraction the database keeps, so
          // the screen and the stored rule can never drift by a factor of a hundred.
          const value = ruleType === 'percentage'
            ? Math.round(num(b.percent ?? 0, { min: 0 }) * 100) / 10000
            : num(b.amount_egp ?? 0, { min: 0 });
          const optionalMoney = v => (v === undefined || v === null || v === '' ? null : num(v, { min: 0 }));
          const optionalTime = v => {
            if (v === undefined || v === null || v === '') return null;
            const parsed = Date.parse(String(v));
            if (!Number.isFinite(parsed)) fail(400, 'Dates must be ISO timestamps');
            return new Date(parsed).toISOString();
          };
          const note = b.note === undefined || b.note === null || b.note === '' ? null : text(b.note, 500);
          try {
            result = toDoc(await one(`SELECT * FROM app.set_commission_rule($1,$2,$3,$4,$5,$6,$7,$8::timestamptz,$9::timestamptz,COALESCE($10::timestamptz, now()),$11)`,
              [sellerType, sellerId, mode, ruleType, value,
                optionalMoney(b.min_egp), optionalMoney(b.max_egp), optionalTime(b.trial_starts_at),
                optionalTime(b.trial_ends_at), optionalTime(b.effective_from), note]));
          } catch (error) {
            const mapped = { '42501': 403, '22023': 400 }[error.code];
            if (mapped) fail(mapped, error.message);
            throw error;
          }
          break;
        }
        // ------------------------------------------------------------ delegation (phase 2)
        // A sales head, a business-unit head or a representative may change a rule for the sellers assigned to
        // them. Every check lives in app.set_commission_rule(): who the caller is, which sellers are theirs, and
        // whether the change fits their limits. These routes only carry the request and the answer.
        case 'GET /v2/admin/delegations': {
          if (!(await one(`SELECT app.is_b2b_admin() AS ok`)).ok) fail(403, 'Admins only');
          const roleLimits = await all(`SELECT * FROM app.commission_role_limits ORDER BY role`);
          const delegates = await all(`SELECT d.*, app.admin_user_email(d.user_id) AS email,
              l.role AS limit_role, l.allowed_modes AS limit_modes, l.allowed_types AS limit_types,
              l.min_percent AS limit_min_percent, l.max_percent AS limit_max_percent,
              l.max_fixed_egp AS limit_max_fixed_egp, l.can_set_caps AS limit_caps,
              l.can_set_trial AS limit_trial, l.can_set_waived AS limit_waived,
              l.max_effective_days_ahead AS limit_days
            FROM app.commission_delegates d
            LEFT JOIN LATERAL app.commission_limits(d.user_id) l ON true
            ORDER BY d.created_at`);
          const assigned = await all(`SELECT s.user_id, s.seller_type, s.seller_id,
              COALESCE(p.company_name, ph.name) AS seller_name
            FROM app.commission_delegate_sellers s
            LEFT JOIN app.supplier_profiles p ON s.seller_type = 'supplier' AND p.company_slug = s.seller_id
            LEFT JOIN app.pharmacies ph ON s.seller_type = 'pharmacy' AND ph.id = s.seller_id
            ORDER BY 3`);
          result = {
            role_limits: roleLimits,
            delegates: delegates.map(d => ({
              user_id: d.user_id, email: d.email, role: d.role, is_active: d.is_active, note: d.note,
              created_at: d.created_at,
              overrides: { allowed_modes: d.allowed_modes, allowed_types: d.allowed_types,
                min_percent: d.min_percent === null ? null : Number(d.min_percent),
                max_percent: d.max_percent === null ? null : Number(d.max_percent),
                max_fixed_egp: d.max_fixed_egp === null ? null : Number(d.max_fixed_egp),
                can_set_caps: d.can_set_caps, can_set_trial: d.can_set_trial, can_set_waived: d.can_set_waived,
                max_effective_days_ahead: d.max_effective_days_ahead },
              limits: { role: d.limit_role, allowed_modes: d.limit_modes, allowed_types: d.limit_types,
                min_percent: Number(d.limit_min_percent ?? 0), max_percent: Number(d.limit_max_percent ?? 0),
                max_fixed_egp: d.limit_max_fixed_egp === null ? null : Number(d.limit_max_fixed_egp),
                can_set_caps: d.limit_caps, can_set_trial: d.limit_trial, can_set_waived: d.limit_waived,
                max_effective_days_ahead: d.limit_days },
              sellers: assigned.filter(s => s.user_id === d.user_id)
                .map(s => ({ seller_type: s.seller_type, seller_id: s.seller_id, seller_name: s.seller_name })),
            })),
          };
          break;
        }
        case 'POST /v2/admin/delegations': {
          if (!(await one(`SELECT app.is_b2b_admin() AS ok`)).ok) fail(403, 'Admins only');
          const b = body(['email', 'user_id', 'role', 'note']);
          if (!['sales_head', 'business_unit_head', 'representative'].includes(b.role)) {
            fail(400, 'role must be sales_head, business_unit_head or representative');
          }
          // Either the account's email or its MedS Hub user id: some accounts were created before the access table
          // had a row for them, and an admin who knows the id should not be blocked by that.
          let target = null;
          if (b.user_id !== undefined && b.user_id !== null && b.user_id !== '') {
            target = { user_id: text(b.user_id, 36) };
          } else {
            target = await one(`SELECT * FROM app.find_user_by_email($1)`, [text(b.email, 320)]);
            if (!target) fail(404, 'No MedS Hub account with that email yet. They have to sign in once before they can be given a commission role.');
          }
          const found = target;
          result = toDoc(await one(`INSERT INTO app.commission_delegates (user_id, role, note, granted_by)
            VALUES ($1,$2,$3,$4)
            ON CONFLICT (user_id) DO UPDATE SET role = EXCLUDED.role, is_active = true,
              note = COALESCE(EXCLUDED.note, app.commission_delegates.note)
            RETURNING *`, [found.user_id, b.role, b.note === undefined ? null : text(b.note, 500), me]));
          status = 201; break;
        }
        case 'PUT /v2/admin/delegations/{userId}': {
          if (!(await one(`SELECT app.is_b2b_admin() AS ok`)).ok) fail(403, 'Admins only');
          const userId = String(p.userId || '');
          const b = body(['role', 'is_active', 'allowed_modes', 'allowed_types', 'min_percent', 'max_percent',
            'max_fixed_egp', 'can_set_caps', 'can_set_trial', 'can_set_waived', 'max_effective_days_ahead', 'note']);
          const sets = []; const values = [userId];
          const put = (column, value, cast) => {
            if (value === undefined) return;
            sets.push(`${column}=$${values.length + 1}${cast || ''}`);
            values.push(value);
          };
          if (b.role !== undefined) {
            if (!['sales_head', 'business_unit_head', 'representative'].includes(b.role)) fail(400, 'Invalid role');
            put('role', b.role);
          }
          put('is_active', b.is_active === undefined ? undefined : b.is_active === true);
          put('allowed_modes', Array.isArray(b.allowed_modes) ? b.allowed_modes : undefined, '::text[]');
          put('allowed_types', Array.isArray(b.allowed_types) ? b.allowed_types : undefined, '::text[]');
          // A null in any limit clears the override, so the person falls back to the role default.
          const numeric = (v) => (v === null ? null : v === undefined ? undefined : num(v, { min: 0 }));
          put('min_percent', numeric(b.min_percent));
          put('max_percent', numeric(b.max_percent));
          put('max_fixed_egp', numeric(b.max_fixed_egp));
          put('can_set_caps', b.can_set_caps === undefined ? undefined : b.can_set_caps === true);
          put('can_set_trial', b.can_set_trial === undefined ? undefined : b.can_set_trial === true);
          put('can_set_waived', b.can_set_waived === undefined ? undefined : b.can_set_waived === true);
          put('max_effective_days_ahead', b.max_effective_days_ahead === undefined || b.max_effective_days_ahead === null
            ? undefined : Math.trunc(num(b.max_effective_days_ahead, { min: 0 })));
          put('note', b.note === undefined ? undefined : (b.note === null ? null : text(b.note, 500)));
          if (!sets.length) fail(400, 'Nothing to change');
          const row = await one(`UPDATE app.commission_delegates SET ${sets.join(', ')} WHERE user_id=$1 RETURNING *`, values);
          if (!row) fail(404, 'No such delegate');
          result = toDoc(row); break;
        }
        case 'POST /v2/admin/delegations/{userId}/sellers': {
          if (!(await one(`SELECT app.is_b2b_admin() AS ok`)).ok) fail(403, 'Admins only');
          const b = body(['seller_type', 'seller_id']);
          const sellerType = text(b.seller_type, 20);
          if (!['supplier', 'pharmacy'].includes(sellerType)) fail(400, 'seller_type must be supplier or pharmacy');
          const sellerId = text(b.seller_id, 64);
          if (sellerType === 'supplier' && !(await one(`SELECT 1 AS ok FROM app.supplier_profiles WHERE company_slug=$1`, [sellerId]))) {
            fail(404, 'No such supplier');
          }
          if (sellerType === 'pharmacy' && !(await one(`SELECT 1 AS ok FROM app.pharmacies WHERE id=$1`, [sellerId]))) {
            fail(404, 'No such pharmacy');
          }
          const row = await one(`INSERT INTO app.commission_delegate_sellers (user_id, seller_type, seller_id, assigned_by)
            VALUES ($1,$2,$3,$4) ON CONFLICT (user_id, seller_type, seller_id) DO NOTHING RETURNING *`,
            [String(p.userId || ''), sellerType, sellerId, me]);
          result = row ? toDoc(row) : { user_id: String(p.userId || ''), seller_type: sellerType, seller_id: sellerId, already_assigned: true };
          status = row ? 201 : 200; break;
        }
        case 'DELETE /v2/admin/delegations/{userId}/sellers/{sellerType}/{sellerId}': {
          if (!(await one(`SELECT app.is_b2b_admin() AS ok`)).ok) fail(403, 'Admins only');
          await db.query(`DELETE FROM app.commission_delegate_sellers WHERE user_id=$1 AND seller_type=$2 AND seller_id=$3`,
            [String(p.userId || ''), String(p.sellerType || ''), decodeURIComponent(String(p.sellerId || ''))]);
          result = { removed: true }; break;
        }
        case 'PUT /v2/admin/delegations/role-limits/{role}': {
          if (!(await one(`SELECT app.is_b2b_admin() AS ok`)).ok) fail(403, 'Admins only');
          const role = String(p.role || '');
          if (!['sales_head', 'business_unit_head', 'representative'].includes(role)) fail(400, 'Invalid role');
          const b = body(['allowed_modes', 'allowed_types', 'min_percent', 'max_percent', 'max_fixed_egp',
            'can_set_caps', 'can_set_trial', 'can_set_waived', 'max_effective_days_ahead']);
          const sets = []; const values = [role];
          const put = (column, value, cast) => {
            if (value === undefined) return;
            sets.push(`${column}=$${values.length + 1}${cast || ''}`);
            values.push(value);
          };
          put('allowed_modes', Array.isArray(b.allowed_modes) ? b.allowed_modes : undefined, '::text[]');
          put('allowed_types', Array.isArray(b.allowed_types) ? b.allowed_types : undefined, '::text[]');
          if (b.min_percent !== undefined) put('min_percent', num(b.min_percent, { min: 0 }));
          if (b.max_percent !== undefined) put('max_percent', num(b.max_percent, { min: 0 }));
          if (b.max_fixed_egp !== undefined) put('max_fixed_egp', b.max_fixed_egp === null ? null : num(b.max_fixed_egp, { min: 0 }));
          if (b.can_set_caps !== undefined) put('can_set_caps', b.can_set_caps === true);
          if (b.can_set_trial !== undefined) put('can_set_trial', b.can_set_trial === true);
          if (b.can_set_waived !== undefined) put('can_set_waived', b.can_set_waived === true);
          if (b.max_effective_days_ahead !== undefined) put('max_effective_days_ahead', Math.trunc(num(b.max_effective_days_ahead, { min: 0 })));
          if (!sets.length) fail(400, 'Nothing to change');
          result = await one(`UPDATE app.commission_role_limits SET ${sets.join(', ')} WHERE role=$1 RETURNING *`, values);
          break;
        }
        case 'GET /v2/commissions/mine': {
          const lim = await one(`SELECT * FROM app.commission_limits($1)`, [me]);
          if (!lim || !lim.role) fail(403, 'You do not have a commission role');
          const rows = await all(`SELECT s.seller_type, s.seller_id,
              COALESCE(p.company_name, ph.name) AS seller_name,
              r.id AS rule_id, r.mode, r.rule_type, r.value, r.min_egp, r.max_egp,
              r.trial_starts_at, r.trial_ends_at, r.effective_from, r.note, r.updated_at,
              t.state, t.rule_type AS applied_type, t.value AS applied_value, t.default_state
            FROM app.commission_delegate_sellers s
            LEFT JOIN app.supplier_profiles p ON s.seller_type = 'supplier' AND p.company_slug = s.seller_id
            LEFT JOIN app.pharmacies ph ON s.seller_type = 'pharmacy' AND ph.id = s.seller_id
            LEFT JOIN app.commission_rules r ON r.seller_type = s.seller_type AND r.seller_id = s.seller_id
            CROSS JOIN LATERAL app.commission_terms(s.seller_type, s.seller_id, now()) t
            WHERE s.user_id = $1 ORDER BY 3, 2`, [me]);
          result = { role: lim.role, limits: lim, sellers: rows.map(r => ({ ...r,
            value: r.value === null ? null : Number(r.value),
            min_egp: r.min_egp === null ? null : Number(r.min_egp),
            max_egp: r.max_egp === null ? null : Number(r.max_egp),
            applied_value: r.applied_value === null ? null : Number(r.applied_value) })) };
          break;
        }
        case 'PUT /v2/commissions/{sellerType}/{sellerId}': {
          // The same setter, and therefore the same checks, as the admin route.
          const sellerType = String(p.sellerType || '');
          if (!['supplier', 'pharmacy'].includes(sellerType)) fail(400, 'sellerType must be supplier or pharmacy');
          const sellerId = decodeURIComponent(String(p.sellerId || ''));
          const b = body(['mode', 'rule_type', 'percent', 'amount_egp', 'min_egp', 'max_egp',
            'trial_starts_at', 'trial_ends_at', 'effective_from', 'note']);
          const ruleType = b.rule_type === 'fixed' ? 'fixed' : 'percentage';
          const mode = ['custom', 'waived', 'inherit'].includes(b.mode) ? b.mode : 'custom';
          const value = ruleType === 'percentage'
            ? Math.round(num(b.percent ?? 0, { min: 0 }) * 100) / 10000
            : num(b.amount_egp ?? 0, { min: 0 });
          const optionalMoney = v => (v === undefined || v === null || v === '' ? null : num(v, { min: 0 }));
          const optionalTime = v => {
            if (v === undefined || v === null || v === '') return null;
            const parsed = Date.parse(String(v));
            if (!Number.isFinite(parsed)) fail(400, 'Dates must be ISO timestamps');
            return new Date(parsed).toISOString();
          };
          const note = b.note === undefined || b.note === null || b.note === '' ? null : text(b.note, 500);
          try {
            result = toDoc(await one(`SELECT * FROM app.set_commission_rule($1,$2,$3,$4,$5,$6,$7,$8::timestamptz,$9::timestamptz,COALESCE($10::timestamptz, now()),$11)`,
              [sellerType, sellerId, mode, ruleType, value, optionalMoney(b.min_egp), optionalMoney(b.max_egp),
                optionalTime(b.trial_starts_at), optionalTime(b.trial_ends_at), optionalTime(b.effective_from), note]));
          } catch (error) {
            const mapped = { '42501': 403, '22023': 400 }[error.code];
            if (mapped) fail(mapped, error.message);
            throw error;
          }
          break;
        }
        case 'GET /v2/supplier/profile': {
          const slug = slugOf(event.queryStringParameters?.company);
          const row = await one(`SELECT company_slug, company_name, website, about, phone, address, logo_url, public_email,
              is_orderable, commission_rate, updated_at FROM app.supplier_profiles WHERE company_slug=$1`, [slug]);
          if (!row) fail(404, 'Company not found');
          // can_edit tells the workspace whether to open the form or say it is read-only, instead of letting a
          // supplier fill a form the server will refuse.
          result = { ...toDoc(row, 'company_slug'), can_edit: (await one(`SELECT app.is_supplier_rep($1) AS ok`, [slug])).ok };
          break;
        }
        case 'PATCH /v2/supplier/profile': {
          const b = body(['company', 'company_name', 'website', 'about', 'phone', 'address', 'logo_url', 'public_email']);
          const slug = slugOf(b.company);
          if (!(await one(`SELECT app.is_supplier_rep($1) AS ok`, [slug])).ok)
            fail(403, 'Only a verified representative of this company can edit its profile');
          // An omitted field keeps its value; an empty string clears it. COALESCE cannot tell those two apart, so
          // the SET list is built from the fields the caller actually sent.
          const sets = []; const values = [slug];
          const put = (column, v, max) => {
            if (v === undefined) return;
            sets.push(`${column}=$${values.length + 1}`);
            values.push(text(v, max, { empty: true }) || null);
          };
          put('company_name', b.company_name, 200); put('website', b.website, 300); put('about', b.about, 4000);
          put('phone', b.phone, 40); put('address', b.address, 300); put('logo_url', b.logo_url, 500);
          put('public_email', b.public_email, 320);
          result = toDoc(sets.length
            ? await one(`UPDATE app.supplier_profiles SET ${sets.join(', ')} WHERE company_slug=$1 RETURNING *`, values)
            : await one(`SELECT * FROM app.supplier_profiles WHERE company_slug=$1`, [slug]), 'company_slug');
          break;
        }
        case 'GET /v2/supplier/team': {
          const slug = slugOf(event.queryStringParameters?.company);
          if (!(await one(`SELECT app.is_supplier_rep($1) AS ok`, [slug])).ok)
            fail(403, 'Only a verified representative of this company can see its team');
          result = (await all(`SELECT id, email, role, status, user_id, invited_by, created_at, updated_at
            FROM app.supplier_team_members WHERE company_slug=$1 ORDER BY created_at DESC LIMIT $2`,
            [slug, limit(100, 200)])).map(r => toDoc(r));
          break;
        }
        case 'POST /v2/supplier/team': {
          const b = body(['company', 'email', 'role']);
          const slug = slugOf(b.company);
          if (!(await one(`SELECT app.is_supplier_rep($1) AS ok`, [slug])).ok)
            fail(403, 'Only a verified representative of this company can invite a teammate');
          const email = text(b.email, 320).toLowerCase();
          if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail(400, 'Invalid email');
          const role = b.role === undefined ? 'editor' : String(b.role);
          if (!['owner', 'editor', 'viewer'].includes(role)) fail(400, 'Invalid role');
          // Re-inviting the same address updates the invite instead of failing on the unique key.
          result = toDoc(await one(`INSERT INTO app.supplier_team_members(company_slug, email, role, status, invited_by)
            VALUES($1,$2,$3,'invited',$4) ON CONFLICT (company_slug, email) DO UPDATE
              SET role=EXCLUDED.role, status='invited', invited_by=EXCLUDED.invited_by RETURNING *`, [slug, email, role, me]));
          status = 201; break;
        }
        case 'PATCH /v2/supplier/team/{memberId}': {
          const b = body(['status', 'role']);
          const id = docId(p.memberId, 'team member id');
          const member = await one(`SELECT company_slug FROM app.supplier_team_members WHERE id=$1`, [id]);
          if (!member) fail(404, 'Team member not found');
          if (!(await one(`SELECT app.is_supplier_rep($1) AS ok`, [member.company_slug])).ok)
            fail(403, 'Only a verified representative of this company can change its team');
          const role = b.role === undefined ? null : String(b.role);
          if (role !== null && !['owner', 'editor', 'viewer'].includes(role)) fail(400, 'Invalid role');
          const next = b.status === undefined ? null : String(b.status);
          if (next !== null && !['invited', 'active', 'revoked'].includes(next)) fail(400, 'Invalid status');
          result = toDoc(await one(`UPDATE app.supplier_team_members SET role=COALESCE($2,role), status=COALESCE($3,status)
            WHERE id=$1 RETURNING *`, [id, role, next]));
          break;
        }
        // ------------------------------------------------------------ platform administrators
        // Who may administer the platform is decided in the database (app.is_admin / app.is_b2b_admin): the
        // platform_admin label, or an active row in app.platform_admin_grants matched on the verified email
        // claim. These routes only expose the list and the one function that owns the grant/remove rules.
        case 'GET /v2/admin/platform-admins': {
          if (!(await one('SELECT app.is_b2b_admin() AS ok')).ok) fail(403, 'Admins only');
          result = (await one('SELECT app.platform_admin_list() AS data')).data;
          break;
        }
        case 'POST /v2/admin/platform-admins': {
          if (!(await one('SELECT app.is_b2b_admin() AS ok')).ok) fail(403, 'Admins only');
          const b = body(['email', 'active']);
          const email = text(b.email, 320).toLowerCase();
          if (b.active !== undefined && typeof b.active !== 'boolean') fail(400, 'Invalid active flag');
          try {
            result = (await one('SELECT app.platform_admin_set($1,$2) AS data', [email, b.active !== false])).data;
          } catch (error) {
            if (error.code === '22023') fail(400, error.message);
            if (error.code === '42501') fail(403, error.message);
            throw error;
          }
          break;
        }
        case 'GET /v2/admin/me': {
          const admin = !!(await one('SELECT app.is_b2b_admin() AS ok')).ok;
          const email = (await one('SELECT app.caller_email() AS email')).email ?? null;
          result = { is_admin: admin, email };
          break;
        }
        // ------------------------------------------------------------ affiliate / referral program
        // Every rule lives in the database (migrations/018-affiliate-program.sql): who may join, what a referral is
        // worth, when an earning exists, who may pay. These cases validate the shape of the request, call those
        // functions, and turn the pg numeric strings into the numbers the two screens format.
        case 'GET /v2/affiliate/me': {
          const settings = settingsNumbers(await one('SELECT * FROM app.affiliate_settings_row()'));
          const partner = await one('SELECT * FROM app.affiliate_partners WHERE user_id=$1', [me]);
          if (!partner) { result = { partner: null, settings, balance: null, referrals: [], earnings: [], payouts: [] }; break; }
          const balance = await one('SELECT * FROM app.affiliate_balance($1)', [partner.id]);
          result = {
            partner: toDoc(partner),
            settings,
            balance: balance ? { accrued_egp: Number(balance.accrued_egp), payable_egp: Number(balance.payable_egp),
              paid_egp: Number(balance.paid_egp), reversed_egp: Number(balance.reversed_egp) } : null,
            referrals: (await all(`SELECT * FROM app.affiliate_referrals WHERE partner_id=$1
              ORDER BY attributed_at DESC, id`, [partner.id])).map(r => toDoc(r)),
            // The collection rows are the owner's (RLS: app.affiliate_collections is admin-only), so the
            // collection's own timestamp is read from the earning: the API never backdates a collection, so
            // created_at and collected_at are the same moment for every row this route can create.
            earnings: (await all(`SELECT e.id, e.kind, e.amount_egp, e.rate, e.status, e.hold_until,
                e.created_at AS collected_at, r.subject_name, r.subject_id
              FROM app.affiliate_earnings e LEFT JOIN app.affiliate_referrals r ON r.id = e.referral_id
              WHERE e.partner_id=$1 ORDER BY e.created_at DESC, e.id`, [partner.id]))
              .map(e => ({ ...e, amount_egp: Number(e.amount_egp), rate: e.rate === null ? null : Number(e.rate) })),
            payouts: (await all(`SELECT * FROM app.affiliate_payouts WHERE partner_id=$1 ORDER BY paid_at DESC, id`,
              [partner.id])).map(y => ({ ...toDoc(y), amount_egp: Number(y.amount_egp) })),
          };
          break;
        }
        case 'POST /v2/affiliate/join': {
          // One click: any signed-in user gets a code. Joining twice returns the same affiliate, never a second one.
          const b = body(['kind', 'company_slug']);
          const kind = b.kind === undefined || b.kind === null || b.kind === '' ? 'person' : String(b.kind);
          if (!['person', 'company'].includes(kind)) fail(400, 'kind must be person or company');
          const slug = b.company_slug === undefined || b.company_slug === null || b.company_slug === '' ? null : text(b.company_slug, 120);
          try {
            result = toDoc(await one('SELECT * FROM app.affiliate_join($1,$2)', [kind, slug]));
          } catch (error) {
            const mapped = { '42501': 403, '22023': 400 }[error.code];
            if (mapped) fail(mapped, error.message);
            throw error;
          }
          break;
        }
        case 'PUT /v2/affiliate/me': {
          // The affiliate keeps its own payout details current; the database refuses anyone else's row, and
          // refuses a status change from a non-admin even when it is smuggled into this body.
          const b = body(['payout_method', 'payout_reference']);
          const partner = await one('SELECT id FROM app.affiliate_partners WHERE user_id=$1', [me]);
          if (!partner) fail(404, 'Join the program first');
          const method = b.payout_method === undefined || b.payout_method === null || b.payout_method === '' ? null : text(b.payout_method, 40);
          const reference = b.payout_reference === undefined || b.payout_reference === null || b.payout_reference === '' ? null : text(b.payout_reference, 120);
          if (method === null && reference === null) fail(400, 'Nothing to save');
          try {
            result = toDoc(await one('SELECT * FROM app.affiliate_set_partner($1,NULL,$2,$3)', [partner.id, method, reference]));
          } catch (error) {
            const mapped = { '42501': 403, '22023': 400 }[error.code];
            if (mapped) fail(mapped, error.message);
            throw error;
          }
          break;
        }
        case 'POST /v2/affiliate/attribute': {
          // Binds a company to a code's owner. The database refuses a self-referral, a supplier that already
          // ordered, a paused code and a program that is off; a second live claim is stored as a conflict.
          const b = body(['code', 'subject_type', 'subject_id', 'subject_name', 'source']);
          const code = text(b.code, 16).toUpperCase();
          const subjectType = text(b.subject_type, 20);
          if (!['supplier', 'employer', 'pharmacy'].includes(subjectType)) fail(400, 'subject_type must be supplier, employer or pharmacy');
          const subjectId = text(b.subject_id, 120);
          const subjectName = b.subject_name === undefined || b.subject_name === null || b.subject_name === '' ? null : text(b.subject_name, 200);
          const source = b.source === undefined || b.source === null || b.source === '' ? 'link' : String(b.source);
          if (!['link', 'code', 'manual'].includes(source)) fail(400, 'source must be link, code or manual');
          try {
            result = toDoc(await one('SELECT * FROM app.affiliate_attribute($1,$2,$3,$4,$5)',
              [code, subjectType, subjectId, subjectName, source]));
          } catch (error) {
            const mapped = { '42501': 403, '22023': 400 }[error.code];
            if (mapped) fail(mapped, error.message);
            throw error;
          }
          break;
        }
        // ------------------------------------------------------------ the owner's affiliate screen
        case 'GET /v2/admin/affiliates': {
          if (!(await one('SELECT app.is_b2b_admin() AS ok')).ok) fail(403, 'Admins only');
          const partners = await all(`SELECT p.*, app.admin_user_email(p.user_id) AS user_email,
              b.accrued_egp, b.payable_egp, b.paid_egp, b.reversed_egp,
              (SELECT count(*)::int FROM app.affiliate_referrals r WHERE r.partner_id = p.id) AS referrals_count,
              (SELECT count(*)::int FROM app.affiliate_referrals r WHERE r.partner_id = p.id
                 AND r.status IN ('pending','conflict')) AS open_count
            FROM app.affiliate_partners p CROSS JOIN LATERAL app.affiliate_balance(p.id) b
            ORDER BY p.joined_at DESC, p.id`);
          const referrals = await all(`SELECT r.*, p.code AS partner_code, app.admin_user_email(p.user_id) AS partner_email
            FROM app.affiliate_referrals r JOIN app.affiliate_partners p ON p.id = r.partner_id
            ORDER BY r.attributed_at DESC, r.id LIMIT $1`, [limit(200, 500)]);
          const collections = await all(`SELECT c.*,
              (SELECT count(*)::int FROM app.affiliate_earnings e WHERE e.collection_id = c.id) AS earnings_count
            FROM app.affiliate_collections c ORDER BY c.collected_at DESC, c.id LIMIT $1`, [limit(100, 500)]);
          const payouts = await all(`SELECT y.*, p.code AS partner_code FROM app.affiliate_payouts y
            JOIN app.affiliate_partners p ON p.id = y.partner_id ORDER BY y.paid_at DESC, y.id LIMIT $1`, [limit(100, 500)]);
          const audit = await all(`SELECT a.id, a.entity, a.entity_id, a.action, a.actor_id, a.created_at,
              app.admin_user_email(a.actor_id) AS actor_email
            FROM app.affiliate_audit a ORDER BY a.created_at DESC, a.id DESC LIMIT 50`);
          result = {
            settings: settingsNumbers(await one('SELECT * FROM app.affiliate_settings_row()')),
            partners: partners.map(p => ({ ...toDoc(p),
              accrued_egp: Number(p.accrued_egp), payable_egp: Number(p.payable_egp), paid_egp: Number(p.paid_egp),
              reversed_egp: Number(p.reversed_egp), referrals_count: Number(p.referrals_count), open_count: Number(p.open_count) })),
            referrals: referrals.map(r => toDoc(r)),
            collections: collections.map(c => ({ ...toDoc(c), base_egp: Number(c.base_egp),
              commission_egp: Number(c.commission_egp), earnings_count: Number(c.earnings_count) })),
            payouts: payouts.map(y => ({ ...toDoc(y), amount_egp: Number(y.amount_egp) })),
            audit,
          };
          break;
        }
        case 'PUT /v2/admin/affiliates/program': {
          const b = body(['program_enabled', 'supplier_rate', 'employer_rate', 'supplier_months', 'employer_months',
            'supplier_cap_egp', 'employer_cap_egp', 'attribution_days_supplier', 'attribution_days_employer', 'hold_days',
            'min_payout_egp', 'activation_bonus_egp', 'review_threshold_egp', 'note']);
          if (b.program_enabled !== undefined && typeof b.program_enabled !== 'boolean') fail(400, 'program_enabled must be true or false');
          // The screen edits a share as a percent ("20" is 20%) and the database stores the fraction (0.2). The
          // conversion happens here once, so a number saved from the screen can never come back a hundred times off.
          const rate = (value, what) => {
            if (value === undefined || value === null || value === '') return undefined;
            const percent = num(value, { min: 0 });
            if (percent > 50) fail(400, `${what} must be a percentage between 0 and 50`);
            return Math.round(percent * 100) / 10000;
          };
          const whole = (value, what, min) => {
            if (value === undefined || value === null || value === '') return undefined;
            const n = num(value, { min });
            if (!Number.isInteger(n)) fail(400, `${what} must be a whole number`);
            return n;
          };
          const amount = value => (value === undefined || value === null || value === '' ? undefined : num(value, { min: 0 }));
          const note = b.note === undefined || b.note === null || b.note === '' ? null : text(b.note, 500);
          try {
            result = settingsNumbers(await one(`SELECT * FROM app.affiliate_set_settings($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`, [
              b.program_enabled ?? undefined,
              rate(b.supplier_rate, 'Supplier share'), rate(b.employer_rate, 'Employer share'),
              whole(b.supplier_months, 'Supplier months', 1), amount(b.supplier_cap_egp), amount(b.employer_cap_egp),
              whole(b.employer_months, 'Employer months', 1),
              whole(b.attribution_days_supplier, 'Supplier claim window', 1),
              whole(b.attribution_days_employer, 'Employer claim window', 1),
              whole(b.hold_days, 'Hold days', 0), amount(b.min_payout_egp), amount(b.activation_bonus_egp),
              amount(b.review_threshold_egp), note]));
          } catch (error) {
            const mapped = { '42501': 403, '22023': 400 }[error.code];
            if (mapped) fail(mapped, error.message);
            throw error;
          }
          break;
        }
        case 'PUT /v2/admin/affiliates/{partnerId}': {
          const partner = docId(p.partnerId, 'affiliate id');
          const b = body(['status', 'note']);
          const status = b.status === undefined || b.status === null || b.status === '' ? null : String(b.status);
          if (status !== null && !['active', 'paused', 'banned'].includes(status)) fail(400, 'status must be active, paused or banned');
          const note = b.note === undefined || b.note === null || b.note === '' ? null : text(b.note, 500);
          try {
            result = toDoc(await one('SELECT * FROM app.affiliate_set_partner($1,$2,NULL,NULL,$3)', [partner, status, note]));
          } catch (error) {
            const mapped = { '42501': 403, '22023': 400 }[error.code];
            if (mapped) fail(mapped, error.message);
            throw error;
          }
          break;
        }
        case 'PATCH /v2/admin/affiliates/referrals/{referralId}': {
          const referral = docId(p.referralId, 'referral id');
          const b = body(['decision', 'note']);
          const decision = text(b.decision, 20);
          if (!['qualified', 'rejected'].includes(decision)) fail(400, 'decision must be qualified or rejected');
          const note = b.note === undefined || b.note === null || b.note === '' ? null : text(b.note, 500);
          try {
            result = toDoc(await one('SELECT * FROM app.affiliate_decide($1,$2,$3)', [referral, decision, note]));
          } catch (error) {
            const mapped = { '42501': 403, '22023': 400 }[error.code];
            if (mapped) fail(mapped, error.message);
            throw error;
          }
          break;
        }
        case 'POST /v2/admin/affiliates/collections': {
          // The only thing that creates an earning. A supplier order is read from the order itself, so its
          // amount cannot be typed wrong; an employer fee is typed because nothing records it yet.
          const b = body(['source_type', 'source_id', 'subject_type', 'subject_id', 'base_egp', 'commission_egp', 'note']);
          const sourceType = text(b.source_type, 20);
          if (!['supplier_order', 'employer_hire'].includes(sourceType)) fail(400, 'source_type must be supplier_order or employer_hire');
          const sourceId = text(b.source_id, 120);
          const subjectType = b.subject_type === undefined || b.subject_type === null || b.subject_type === '' ? 'supplier' : String(b.subject_type);
          const subjectId = b.subject_id === undefined || b.subject_id === null || b.subject_id === '' ? null : text(b.subject_id, 120);
          const base = b.base_egp === undefined || b.base_egp === null || b.base_egp === '' ? null : num(b.base_egp, { min: 0 });
          const commission = b.commission_egp === undefined || b.commission_egp === null || b.commission_egp === '' ? null : num(b.commission_egp, { min: 0 });
          const note = b.note === undefined || b.note === null || b.note === '' ? null : text(b.note, 500);
          try {
            const row = await one('SELECT * FROM app.affiliate_record_collection($1,$2,$3,$4,$5,$6,NULL,$7)',
              [sourceType, sourceId, subjectType, subjectId, base, commission, note]);
            result = { ...toDoc(row), base_egp: Number(row.base_egp), commission_egp: Number(row.commission_egp) };
            status = 201;
          } catch (error) {
            const mapped = { '42501': 403, '22023': 400 }[error.code];
            if (mapped) fail(mapped, error.message);
            throw error;
          }
          break;
        }
        case 'POST /v2/admin/affiliates/{partnerId}/payouts': {
          const partner = docId(p.partnerId, 'affiliate id');
          const b = body(['amount_egp', 'method', 'reference', 'note']);
          const amount = num(b.amount_egp, { min: 0.01 });
          const method = text(b.method, 40);
          const reference = text(b.reference, 120);
          const note = b.note === undefined || b.note === null || b.note === '' ? null : text(b.note, 500);
          try {
            const row = await one('SELECT * FROM app.affiliate_pay($1,$2,$3,$4,$5)', [partner, amount, method, reference, note]);
            result = { ...toDoc(row), amount_egp: Number(row.amount_egp) };
            status = 201;
          } catch (error) {
            const mapped = { '42501': 403, '22023': 400 }[error.code];
            if (mapped) fail(mapped, error.message);
            throw error;
          }
          break;
        }
        case 'POST /v2/admin/affiliates/collections/{collectionId}/reverse': {
          // A commission that was refunded: reverses the accruals that collection created. Money already paid out
          // is never clawed back here - the database refuses and says to deduct it from the next payout instead.
          const collection = docId(p.collectionId, 'collection id');
          const b = body(['reason']);
          const reason = text(b.reason, 500);
          try {
            result = { reversed: (await one('SELECT app.affiliate_reverse_collection($1,$2) AS n', [collection, reason])).n };
          } catch (error) {
            const mapped = { '42501': 403, '22023': 400 }[error.code];
            if (mapped) fail(mapped, error.message);
            throw error;
          }
          break;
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
  'GET /v2/b2b/me', 'POST /v2/b2b/buyers', 'PATCH /v2/b2b/buyers/{buyerId}', 'GET /v2/b2b/suppliers',
  'POST /v2/b2b/suppliers', 'GET /v2/b2b/suppliers/{slug}/products', 'POST /v2/b2b/supplier/products',
  'PATCH /v2/b2b/supplier/products/{productId}', 'POST /v2/b2b/orders', 'GET /v2/b2b/orders',
  'GET /v2/b2b/orders/{orderId}', 'PATCH /v2/b2b/orders/{orderId}', 'GET /v2/b2b/admin/overview',
  'GET /v2/admin/employers', 'POST /v2/admin/employers/onboard',
  'POST /v2/employer/companies', 'POST /v2/admin/employers/{companyId}/verify',
  'GET /v2/admin/platform-admins', 'POST /v2/admin/platform-admins', 'GET /v2/admin/me',
  'GET /v2/admin/commissions', 'PUT /v2/admin/commissions/{sellerType}/{sellerId}',
  'GET /v2/admin/delegations', 'POST /v2/admin/delegations', 'PUT /v2/admin/delegations/{userId}',
  'POST /v2/admin/delegations/{userId}/sellers', 'DELETE /v2/admin/delegations/{userId}/sellers/{sellerType}/{sellerId}',
  'PUT /v2/admin/delegations/role-limits/{role}',
  'GET /v2/commissions/mine', 'PUT /v2/commissions/{sellerType}/{sellerId}',
  'GET /v2/pharmacy/mine', 'POST /v2/pharmacy', 'GET /v2/pharmacy/{pharmacyId}/stock',
  'POST /v2/pharmacy/{pharmacyId}/stock', 'POST /v2/pharmacy/{pharmacyId}/sales',
  'GET /v2/pharmacy/{pharmacyId}/sales',
  'GET /v2/supplier/profile', 'PATCH /v2/supplier/profile', 'GET /v2/supplier/team', 'POST /v2/supplier/team',
  'PATCH /v2/supplier/team/{memberId}',
  'GET /v2/affiliate/me', 'POST /v2/affiliate/join', 'PUT /v2/affiliate/me', 'POST /v2/affiliate/attribute',
  'GET /v2/admin/affiliates', 'PUT /v2/admin/affiliates/program', 'PUT /v2/admin/affiliates/{partnerId}',
  'PATCH /v2/admin/affiliates/referrals/{referralId}', 'POST /v2/admin/affiliates/collections',
  'POST /v2/admin/affiliates/collections/{collectionId}/reverse', 'POST /v2/admin/affiliates/{partnerId}/payouts',
]);
