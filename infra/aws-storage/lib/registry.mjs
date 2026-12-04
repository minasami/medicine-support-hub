// Appwrite Storage bucket id -> S3 prefix + policy. Derived from the repo (apps/web/src/lib/*, apps/web/src/components/*,
// functions/*/src), NOT from the live Appwrite console (reads are capped until 2026-12-27 02:00 Cairo). The live bucket list
// is only known from docs (infra notes 2026-10-11): `prescription-images` (2 files, Rx) and `6a6b3968000d4e677161`
// ("medicine-support-hub", 0 files). The other ids are referenced by the code and may or may not exist in Appwrite;
// the migration script discovers the real list before copying.
//
// S3 key = `<prefix><fileId>`. The fileId is preserved on migration so DB rows that store Appwrite file ids
// (prescriptions.image_id, order_messages.attachments, claim proof_file_id, ...) keep resolving. New uploads get a random
// opaque id; the original filename is never part of the key (an Rx file name can contain a patient's real name).
const MB = 1024 * 1024;
const IMG_MAX = 2_000_000; // same limit as company-product-listing (MAX_IMAGE_BYTES)
const IMG = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const DOC = ['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];

/**
 * read: 'owner'  -> only the uploader (and configured admins) get a presigned GET (auth required)
 *       'public' -> readable without auth through the redirect route (logos / product images; Appwrite had read("any"))
 * holdOnAppwrite: the web client keeps this bucket on Appwrite under the global `aws` toggle until it is named explicitly in
 *   VITE_STORAGE_BACKEND_OVERRIDES. 'function' = an Appwrite function (not touched by this PR) reads/stamps the file by id;
 *   'stored-view-url' = callers save the returned view URL in records and open it as a plain link, which a private bucket cannot serve.
 */
export const BUCKETS = Object.freeze({
  'prescription-images': {
    prefix: 'rx/prescription-images/', read: 'owner', uploadable: true, maxBytes: 10 * MB, holdOnAppwrite: 'function',
    types: [...IMG, 'image/heic', 'image/heif'], usedBy: 'PrescriptionUpload, OrderChat, barcode-scan; ocr-prescription-parser, rx-order-service, delete-account',
  },
  medical_documents: {
    prefix: 'docs/medical-documents/', read: 'owner', uploadable: true, maxBytes: 10 * MB, holdOnAppwrite: 'stored-view-url',
    types: [...IMG, 'application/pdf'], usedBy: 'appwrite-storage.ts default bucket (psp-directory, ngo-directory attachments)',
  },
  company_documents: {
    prefix: 'company/documents/', read: 'public', uploadable: true, maxBytes: IMG_MAX, holdOnAppwrite: null,
    types: IMG, usedBy: 'company-profile-update-form (logo; its URL is stored on the profile, so it must stay publicly readable)',
  },
  company_product_images: {
    prefix: 'company/product-images/', read: 'public', uploadable: true, maxBytes: IMG_MAX, holdOnAppwrite: null,
    types: IMG, usedBy: 'company-product-listing (image_url stored on the product)',
  },
  company_claim_proofs: {
    prefix: 'company/claim-proofs/', read: 'owner', uploadable: true, maxBytes: 10 * MB, holdOnAppwrite: 'function',
    types: [...DOC, 'image/jpeg', 'image/png'], extensions: ['pdf', 'png', 'jpg', 'jpeg', 'docx'],
    usedBy: 'company-claim-proof.ts; provision-company-workspace (claim-stamp rewrites the file permissions)',
  },
  pl_licences: {
    prefix: 'pharmalink/licences/', read: 'owner', uploadable: false, maxBytes: 10 * MB, holdOnAppwrite: 'function',
    types: [...DOC, ...IMG], usedBy: 'pharmalink-service (reads the licence file by id; no web uploader found in the repo, so uploads stay disabled until one exists; migration target only)',
  },
  '6a6b3968000d4e677161': {
    prefix: 'legacy/6a6b3968000d4e677161/', read: 'owner', uploadable: false, maxBytes: 10 * MB, holdOnAppwrite: null,
    types: [], usedBy: '"medicine-support-hub" bucket, 0 files on 2026-10-11, no code references; migration target only',
  },
});

/** Prefix used by the migration for a bucket that exists in Appwrite but is unknown to this registry. Owner/admin-only. */
export const legacyPrefix = bucketId => `legacy/${bucketId}/`;

export const BUCKET_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/;
export const FILE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/;
export const OWNER_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const UNOWNED = '_unowned'; // migrated files whose Appwrite permissions name no single user: admin-only

export const bucketDef = id => (Object.hasOwn(BUCKETS, id) ? BUCKETS[id] : null);
export const objectKey = (def, fileId) => `${def.prefix}${fileId}`;

/** Extension the client declares (only the extension is sent, never the file name, which can contain a patient's name). */
export const declaredExtension = body => {
  const raw = body.extension != null ? String(body.extension) : body.filename != null ? String(body.filename).split('.').pop() : null;
  return raw == null ? null : raw.replace(/^\./, '').toLowerCase();
};

export function validateUpload(def, { size, contentType, extension }) {
  if (!def?.uploadable) return 'bucket does not accept uploads';
  if (!Number.isInteger(size) || size <= 0) return 'size must be a positive integer';
  if (size > def.maxBytes) return `file is larger than ${def.maxBytes % MB === 0 ? def.maxBytes / MB : def.maxBytes / 1e6} MB`;
  const type = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (!def.types.includes(type)) return 'content type is not allowed for this bucket';
  if (def.extensions && !(extension && def.extensions.includes(extension))) return 'file extension is not allowed for this bucket';
  return null;
}

export const normalizeType = contentType => String(contentType || '').split(';')[0].trim().toLowerCase();
