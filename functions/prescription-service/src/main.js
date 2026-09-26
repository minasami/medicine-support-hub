// src/main.js - Prescription Management Service
// Runtime: Node 22 (node-22.0 ESM)
// Scopes Required: documents.read, documents.write, files.read, teams.read, users.read

import {
  Client as AppwriteClient,
  Databases as AppwriteDatabases,
  Storage as AppwriteStorage,
  Teams as AppwriteTeams,
  Account as AppwriteAccount,
  Query as AppwriteQuery,
  ID as AppwriteID,
  Permission as AppwritePermission,
  Role as AppwriteRole,
} from 'node-appwrite';

// Strict State Machine
export const VALID_TRANSITIONS = {
  pending_review: ['routed', 'cancelled'],
  routed: ['accepted', 'reassigned', 'cancelled'],
  accepted: ['dispensed', 'reassigned', 'cancelled'],
  reassigned: ['accepted', 'reassigned', 'cancelled'],
  dispensed: [], // terminal
  cancelled: [], // terminal
};

// Required Environment Configuration Keys
export const REQUIRED_ENV_VARS = [
  'DATABASE_ID',
  'MANAGEMENT_TEAM_ID',
  'PRESCRIPTIONS_COLLECTION_ID',
  'ITEMS_COLLECTION_ID',
  'PHARMACIES_COLLECTION_ID',
  'STORAGE_BUCKET_ID',
];

// Production Resource Identifiers (Used for safety guards)
export const PRODUCTION_RESOURCE_IDS = [
  'medicine_support_hub',
  'prescription-images',
  '6a69695400002dade84d',
];

// Factory function allowing dependency injection for unit and isolation testing
export function createPrescriptionHandler(injected = {}) {
  const Client = injected.Client || AppwriteClient;
  const Databases = injected.Databases || AppwriteDatabases;
  const Storage = injected.Storage || AppwriteStorage;
  const Teams = injected.Teams || AppwriteTeams;
  const Account = injected.Account || AppwriteAccount;
  const Query = injected.Query || AppwriteQuery;
  const ID = injected.ID || AppwriteID;
  const Permission = injected.Permission || AppwritePermission;
  const Role = injected.Role || AppwriteRole;

  // Active in-process locks to prevent concurrent interleaving within the same execution instance
  const activeLocks = new Set();

  return async function prescriptionHandler({ req, res, log, error }) {
    // 1. Safe Body Parsing (Prevents Unhandled SyntaxErrors / crashes)
    let body = {};
    if (req.bodyJson && typeof req.bodyJson === 'object') {
      body = req.bodyJson;
    } else if (typeof req.body === 'string' && req.body.trim().length > 0) {
      try {
        body = JSON.parse(req.body);
      } catch {
        return res.json({ ok: false, error: 'Malformed request: Invalid JSON body' }, 400);
      }
    } else if (req.body && typeof req.body === 'object') {
      body = req.body;
    }

    // 2. Strict Environment Variable Validation
    const env = injected.env || process.env;
    for (const envVar of REQUIRED_ENV_VARS) {
      if (!env[envVar]) {
        error(`Configuration error: Missing required environment variable '${envVar}'`);
        return res.json({ ok: false, error: `Server configuration error: Missing '${envVar}'` }, 500);
      }
    }

    const DATABASE_ID = env.DATABASE_ID;
    const MANAGEMENT_TEAM_ID = env.MANAGEMENT_TEAM_ID;
    const PRESCRIPTIONS_COLLECTION_ID = env.PRESCRIPTIONS_COLLECTION_ID;
    const ITEMS_COLLECTION_ID = env.ITEMS_COLLECTION_ID;
    const PHARMACIES_COLLECTION_ID = env.PHARMACIES_COLLECTION_ID;
    const STORAGE_BUCKET_ID = env.STORAGE_BUCKET_ID;
    const LOCKS_COLLECTION_ID = env.LOCKS_COLLECTION_ID || PRESCRIPTIONS_COLLECTION_ID;
    const CLAIMS_COLLECTION_ID = env.CLAIMS_COLLECTION_ID || PRESCRIPTIONS_COLLECTION_ID;
    const LOCK_TTL_MS = parseInt(env.LOCK_TTL_MS || '30000', 10);

    // Optional environment guard for isolated test runners
    if (injected.rejectProductionResources) {
      const configuredIds = [DATABASE_ID, MANAGEMENT_TEAM_ID, STORAGE_BUCKET_ID];
      const prodCollision = configuredIds.find((id) => PRODUCTION_RESOURCE_IDS.includes(id));
      if (prodCollision) {
        throw new Error(`SECURITY GUARD: Execution rejected - targeting production resource '${prodCollision}'`);
      }
    }

    // 3. Authentication & Header Resolution
    const apiKey = req.headers['x-appwrite-key'] || env.APPWRITE_API_KEY;
    const userJwt = req.headers['x-appwrite-user-jwt'] || req.headers['x-appwrite-jwt'];

    if (!userJwt) {
      return res.json({ ok: false, error: 'Unauthorized: Missing session JWT' }, 401);
    }
    if (!apiKey) {
      error('Server misconfiguration: Missing execution API key');
      return res.json({ ok: false, error: 'Internal server configuration error' }, 500);
    }

    const endpoint = env.APPWRITE_FUNCTION_API_ENDPOINT || 'https://fra.cloud.appwrite.io/v1';
    const projectId = env.APPWRITE_FUNCTION_PROJECT_ID;

    // Initialize Privileged Server Client
    const adminClient = new Client().setEndpoint(endpoint).setProject(projectId).setKey(apiKey);
    const db = new Databases(adminClient);
    const storage = new Storage(adminClient);
    const teams = new Teams(adminClient);

    // Initialize User Client to Verify Session
    const userClient = new Client().setEndpoint(endpoint).setProject(projectId).setJWT(userJwt);
    const account = new Account(userClient);

    let caller;
    try {
      caller = await account.get();
    } catch (err) {
      error(`Failed to verify caller JWT with /account: ${err.message}`);
      return res.json({ ok: false, error: 'Unauthorized: Invalid or expired session' }, 401);
    }

    const callerId = caller.$id;
    const action = body.action || (req.path && req.path !== '/' ? req.path.replace(/^\//, '') : null);

    // -------------------------------------------------------------------------
    // Authority Verification Helpers (Paginated + includes Administrator role)
    // -------------------------------------------------------------------------

    async function verifyManagementAuthority(userId) {
      if (!userId) return false;
      let offset = 0;
      const limit = 50;
      const allowedRoles = ['admin', 'administrator', 'owner', 'manager'];
      try {
        while (true) {
          const response = await teams.listMemberships(MANAGEMENT_TEAM_ID, [
            Query.limit(limit),
            Query.offset(offset),
          ]);
          const memberships = response.memberships || [];
          const match = memberships.find(
            (m) =>
              m.userId === userId &&
              m.confirm === true &&
              Array.isArray(m.roles) &&
              m.roles.some((r) => allowedRoles.includes(r.toLowerCase().trim()))
          );
          if (match) return true;
          if (memberships.length < limit) break;
          offset += limit;
        }
        return false;
      } catch {
        return false;
      }
    }

    async function verifyPharmacyAuthority(teamId, userId) {
      if (!teamId || !userId) return false;
      let offset = 0;
      const limit = 50;
      const allowedRoles = ['pharmacist', 'pharmacy', 'owner', 'admin', 'administrator'];
      try {
        while (true) {
          const response = await teams.listMemberships(teamId, [
            Query.limit(limit),
            Query.offset(offset),
          ]);
          const memberships = response.memberships || [];
          const match = memberships.find(
            (m) =>
              m.userId === userId &&
              m.confirm === true &&
              Array.isArray(m.roles) &&
              m.roles.some((r) => allowedRoles.includes(r.toLowerCase().trim()))
          );
          if (match) return true;
          if (memberships.length < limit) break;
          offset += limit;
        }
        return false;
      } catch {
        return false;
      }
    }

    async function resolveAuthoritativePharmacyTeam(pharmacyId) {
      try {
        const pharmacy = await db.getDocument(DATABASE_ID, PHARMACIES_COLLECTION_ID, pharmacyId);
        if (!pharmacy || pharmacy.is_active !== true) {
          throw new Error('Pharmacy is inactive, unlisted, or unverified');
        }
        if (!pharmacy.team_id || typeof pharmacy.team_id !== 'string' || !pharmacy.team_id.trim()) {
          throw new Error('Pharmacy lacks an authoritative backing team ID');
        }
        return { pharmacy, teamId: pharmacy.team_id.trim() };
      } catch (err) {
        throw new Error(`Invalid destination pharmacy: ${err.message}`);
      }
    }

    // -------------------------------------------------------------------------
    // Distributed Database Mutex Locking Helpers (with Ownership Token & Stale Recovery)
    // -------------------------------------------------------------------------
    async function acquireDatabaseLock(prescriptionId, callerUserId, operationId, actionName) {
      const lockDocId = `lock_${prescriptionId}`;
      const lockToken = `tok_${operationId}_${Math.random().toString(36).slice(2)}`;
      const now = Date.now();
      const expiresAt = now + LOCK_TTL_MS;

      const lockPayload = {
        user_id: 'SYSTEM_LOCK',
        status: 'locked',
        image_id: operationId,
        parse_source: 'db_mutex',
        confidence_score: 0.0,
        ai_parsed_json: JSON.stringify({
          lock_token: lockToken,
          worker_id: callerUserId,
          expires_at: expiresAt,
          prescription_id: prescriptionId,
        }),
      };

      const lockPermissions = [
        Permission.read(Role.user(callerUserId)),
        Permission.read(Role.team(MANAGEMENT_TEAM_ID)),
      ];

      try {
        await db.createDocument(
          DATABASE_ID,
          LOCKS_COLLECTION_ID,
          lockDocId,
          lockPayload,
          lockPermissions
        );
        return { lockDocId, lockToken, expiresAt, acquired: true };
      } catch (err) {
        if (err.code === 409 || err.message?.includes('already exists')) {
          try {
            const existingLock = await db.getDocument(DATABASE_ID, LOCKS_COLLECTION_ID, lockDocId);
            let meta = {};
            try {
              meta = existingLock.ai_parsed_json ? JSON.parse(existingLock.ai_parsed_json) : {};
            } catch {}

            const existingExpiresAt = meta.expires_at || (existingLock.$createdAt ? new Date(existingLock.$createdAt).getTime() + LOCK_TTL_MS : 0);

            if (Date.now() < existingExpiresAt) {
              const remainingSec = Math.ceil((existingExpiresAt - Date.now()) / 1000);
              throw new Error(`Conflict: A concurrent ${actionName} operation is already in progress for this prescription (database lock active, expires in ${remainingSec}s)`);
            }

            // Lock is stale: attempt safe eviction and claim
            error(`Evicting stale database lock for ${prescriptionId} (expired ${Date.now() - existingExpiresAt}ms ago)`);
            try {
              await db.deleteDocument(DATABASE_ID, LOCKS_COLLECTION_ID, lockDocId);
            } catch {}

            await db.createDocument(
              DATABASE_ID,
              LOCKS_COLLECTION_ID,
              lockDocId,
              lockPayload,
              lockPermissions
            );
            return { lockDocId, lockToken, expiresAt, acquired: true };
          } catch (staleErr) {
            if (staleErr.message?.includes('Conflict:')) throw staleErr;
          }
          throw new Error(`Conflict: A concurrent ${actionName} operation is already in progress for this prescription (database lock held)`);
        }
        throw err;
      }
    }

    async function releaseDatabaseLock(lockDocId, lockToken) {
      if (!lockDocId || !lockToken) return;
      try {
        const existingLock = await db.getDocument(DATABASE_ID, LOCKS_COLLECTION_ID, lockDocId);
        let meta = {};
        try {
          meta = existingLock.ai_parsed_json ? JSON.parse(existingLock.ai_parsed_json) : {};
        } catch {}

        // Fencing check: verify lock token still matches before deleting
        if (meta.lock_token === lockToken) {
          await db.deleteDocument(DATABASE_ID, LOCKS_COLLECTION_ID, lockDocId);
        } else {
          error(`[Lock] Lock token mismatch during release: expected ${lockToken}, current ${meta.lock_token}. Successor lock preserved.`);
        }
      } catch (err) {
        if (err.code !== 404 && !err.message?.includes('not found')) {
          error(`Failed to release database lock ${lockDocId}: ${err.message}`);
        }
      }
    }

    // Helper: Cascade Child Item ACL Update with Concurrency Verification & Pagination
    async function cascadeChildItemsAcl(prescriptionId, targetPermissions, expectedParentState, modifiedItems = []) {
      let offset = 0;
      const limit = 50;
      let totalUpdated = 0;

      while (true) {
        const parentCurrent = await db.getDocument(DATABASE_ID, PRESCRIPTIONS_COLLECTION_ID, prescriptionId);
        if (
          parentCurrent.$updatedAt !== expectedParentState.updatedAt ||
          parentCurrent.pharmacy_id !== expectedParentState.pharmacyId
        ) {
          throw new Error('Conflict: Prescription was modified concurrently during child cascade');
        }

        const page = await db.listDocuments(DATABASE_ID, ITEMS_COLLECTION_ID, [
          Query.equal('prescription_id', prescriptionId),
          Query.limit(limit),
          Query.offset(offset),
        ]);

        if (!page || !page.documents || page.documents.length === 0) break;

        for (const item of page.documents) {
          modifiedItems.push({ id: item.$id, prevPermissions: item.$permissions || [] });
          await db.updateDocument(DATABASE_ID, ITEMS_COLLECTION_ID, item.$id, {}, targetPermissions);
          totalUpdated++;
        }

        const parentPostCheck = await db.getDocument(DATABASE_ID, PRESCRIPTIONS_COLLECTION_ID, prescriptionId);
        if (
          parentPostCheck.$updatedAt !== expectedParentState.updatedAt ||
          parentPostCheck.pharmacy_id !== expectedParentState.pharmacyId
        ) {
          throw new Error('Conflict: Prescription was modified concurrently during child cascade');
        }

        if (page.documents.length < limit) break;
        offset += limit;
      }

      return totalUpdated;
    }

    // Helper: Safe Rollback for Child Items with Verified Access Quarantine Guarantee
    async function rollbackChildItems(modifiedItems, targetTeamId) {
      const childErrors = [];
      const quarantineVerificationFailures = [];

      for (const item of modifiedItems) {
        let restored = false;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const updated = await db.updateDocument(DATABASE_ID, ITEMS_COLLECTION_ID, item.id, {}, item.prevPermissions);
            const remainingTargetPerm = (updated.$permissions || []).some((p) => p.includes(`team:${targetTeamId}`));
            if (!remainingTargetPerm) {
              restored = true;
              break;
            }
          } catch (rbErr) {
            if (attempt === 1) {
              childErrors.push(`Failed to restore item ${item.id}: ${rbErr.message}`);
            }
          }
        }

        if (!restored) {
          // Execute Access Quarantine: forcefully strip target team grant
          try {
            const currentItem = await db.getDocument(DATABASE_ID, ITEMS_COLLECTION_ID, item.id);
            const currentPerms = currentItem.$permissions || [];
            const sanitizedPerms = currentPerms.filter((p) => !p.includes(`team:${targetTeamId}`));
            const qUpdated = await db.updateDocument(DATABASE_ID, ITEMS_COLLECTION_ID, item.id, {}, sanitizedPerms);

            // Explicit Verification: Check that the update actually removed the team grant
            const verifyPerms = qUpdated.$permissions || [];
            const hasForbiddenTeam = verifyPerms.some((p) => p.includes(`team:${targetTeamId}`));
            if (hasForbiddenTeam) {
              const verifyMsg = `CRITICAL: Quarantine verification failed for item ${item.id}: team:${targetTeamId} still present`;
              error(verifyMsg);
              quarantineVerificationFailures.push(verifyMsg);
            } else {
              error(`ACCESS QUARANTINE VERIFIED: Stripped team:${targetTeamId} from item ${item.id}`);
            }
          } catch (qErr) {
            const failMsg = `CRITICAL: Quarantine write failed for item ${item.id}: ${qErr.message}`;
            error(failMsg);
            quarantineVerificationFailures.push(failMsg);
          }
        }
      }
      return { childErrors, quarantineVerificationFailures };
    }

    // -------------------------------------------------------------------------
    // 0. ACTION: REGISTER UPLOAD INTENT (Bound to Verified Storage Upload)
    // -------------------------------------------------------------------------
    if (action === 'register_upload' || action === 'prescriptions.register_upload') {
      const { file_id } = body;
      if (!file_id || typeof file_id !== 'string' || !file_id.trim()) {
        return res.json({ ok: false, error: "Missing required 'file_id'" }, 400);
      }
      const cleanFileId = file_id.trim();
      const uploadDocId = `upload_${cleanFileId}`;

      // 1. Verify upload in storage: check existence and uploader ownership
      try {
        const file = await storage.getFile(STORAGE_BUCKET_ID, cleanFileId);
        const hasDeletePermission = file.$permissions?.includes(`delete("user:${callerId}")`);
        const hasReadPermission = file.$permissions?.includes(`read("user:${callerId}")`);
        if (!hasDeletePermission || !hasReadPermission) {
          return res.json(
            { ok: false, error: 'Forbidden: Caller is not the verified uploader of this file in storage; delete permission required' },
            403
          );
        }
      } catch (storageErr) {
        if (storageErr.code === 404 || storageErr.message?.includes('not found')) {
          return res.json({ ok: false, error: `Storage file not found: ${cleanFileId}` }, 404);
        }
        return res.json({ ok: false, error: `Storage verification failed: ${storageErr.message}` }, 400);
      }

      // 2. Create upload provenance registration document
      try {
        const uploadDoc = await db.createDocument(
          DATABASE_ID,
          CLAIMS_COLLECTION_ID,
          uploadDocId,
          {
            user_id: callerId,
            status: 'registered',
            image_id: cleanFileId,
            parse_source: 'upload_intent',
            confidence_score: 1.0,
            ai_parsed_json: JSON.stringify({
              uploader_id: callerId,
              file_id: cleanFileId,
              registered_at: Date.now(),
            }),
          },
          [
            Permission.read(Role.user(callerId)),
            Permission.read(Role.team(MANAGEMENT_TEAM_ID)),
          ]
        );
        return res.json({ ok: true, claim: uploadDoc }, 201);
      } catch (err) {
        if (err.code === 409 || err.message?.includes('already exists')) {
          try {
            const existing = await db.getDocument(DATABASE_ID, CLAIMS_COLLECTION_ID, uploadDocId);
            if (existing.user_id !== callerId) {
              return res.json({ ok: false, error: 'Forbidden: File ID registered by another user' }, 403);
            }
            return res.json({ ok: false, error: 'Conflict: File upload already registered' }, 409);
          } catch {
            return res.json({ ok: false, error: 'Conflict: File upload already registered' }, 409);
          }
        }
        return res.json({ ok: false, error: err.message }, 500);
      }
    }

    // -------------------------------------------------------------------------
    // 1. ACTION: CREATE PRESCRIPTION (Gateway Ingestion with Atomic Image Claim)
    // -------------------------------------------------------------------------
    if (action === 'create' || action === 'prescriptions.create') {
      let claimCreated = false;
      let claimDocId = null;

      try {
        const { items = [], image_id } = body;

        if (!Array.isArray(items) || items.length === 0) {
          return res.json({ ok: false, error: 'Prescription must contain at least one valid medication item' }, 400);
        }

        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          if (!item || typeof item !== 'object' || !item.drug_name || typeof item.drug_name !== 'string' || !item.drug_name.trim()) {
            return res.json({ ok: false, error: `Item at index ${i} is missing required 'drug_name'` }, 400);
          }
        }

        if (image_id) {
          const cleanImageId = image_id.trim();
          const uploadDocId = `upload_${cleanImageId}`;
          claimDocId = `claim_${cleanImageId}`;

          // Verify upload provenance registration exists and belongs to caller
          try {
            const uploadRec = await db.getDocument(DATABASE_ID, CLAIMS_COLLECTION_ID, uploadDocId);
            if (uploadRec.user_id !== callerId) {
              return res.json(
                { ok: false, error: 'Forbidden: Referenced image is registered or claimed by another user' },
                403
              );
            }
          } catch (getRegErr) {
            // Fallback for direct uploads: verify ownership directly against storage if not pre-registered
            try {
              const file = await storage.getFile(STORAGE_BUCKET_ID, cleanImageId);
              const hasDeletePermission = file.$permissions?.includes(`delete("user:${callerId}")`);
              const hasReadPermission = file.$permissions?.includes(`read("user:${callerId}")`);
              if (!hasDeletePermission || !hasReadPermission) {
                return res.json(
                  { ok: false, error: 'Forbidden: Caller does not hold upload ownership for this file; delete permission required' },
                  403
                );
              }
            } catch (storageErr) {
              return res.json({ ok: false, error: `Invalid image reference: ${storageErr.message}` }, 400);
            }
          }

          // Atomic Database Claim via Document Uniqueness
          // Primary key uniqueness guarantees no two simultaneous requests can both create claim_<image_id>
          try {
            await db.createDocument(
              DATABASE_ID,
              CLAIMS_COLLECTION_ID,
              claimDocId,
              {
                user_id: callerId,
                status: 'claimed',
                image_id: cleanImageId,
                parse_source: 'image_claim',
                confidence_score: 1.0,
                ai_parsed_json: JSON.stringify({
                  claimed_by: callerId,
                  claimed_at: Date.now(),
                }),
              },
              [
                Permission.read(Role.user(callerId)),
                Permission.read(Role.team(MANAGEMENT_TEAM_ID)),
              ]
            );
            claimCreated = true;
          } catch (claimErr) {
            if (claimErr.code === 409 || claimErr.message?.includes('already exists')) {
              try {
                const existingClaim = await db.getDocument(DATABASE_ID, CLAIMS_COLLECTION_ID, claimDocId);
                if (existingClaim.user_id !== callerId) {
                  return res.json(
                    { ok: false, error: 'Forbidden: Referenced image is registered or claimed by another user' },
                    403
                  );
                }
              } catch {}
              return res.json(
                { ok: false, error: 'Conflict: Referenced image has already been claimed by an existing prescription' },
                409
              );
            }
            throw claimErr;
          }
        }

        const prescriptionId = ID.unique();
        const initialStatus = 'pending_review';

        const initialPermissions = [
          Permission.read(Role.user(callerId)),
          Permission.read(Role.team(MANAGEMENT_TEAM_ID)),
        ];

        const prescriptionDoc = await db.createDocument(
          DATABASE_ID,
          PRESCRIPTIONS_COLLECTION_ID,
          prescriptionId,
          {
            user_id: callerId,
            image_id: image_id || null,
            status: initialStatus,
            parse_source: 'client_service',
            confidence_score: 1.0,
          },
          initialPermissions
        );

        const createdItems = [];
        try {
          for (const item of items) {
            const itemId = ID.unique();
            const itemDoc = await db.createDocument(
              DATABASE_ID,
              ITEMS_COLLECTION_ID,
              itemId,
              {
                prescription_id: prescriptionId,
                drug_name: item.drug_name.trim(),
                suggested_dose: item.suggested_dose || '',
                frequency: item.frequency || '',
                duration: item.duration || '',
                status: 'pending',
                user_edited: false,
              },
              initialPermissions
            );
            createdItems.push(itemDoc);
          }
        } catch (itemErr) {
          error(`Failed creating items for prescription ${prescriptionId}: ${itemErr.message}. Executing rollback.`);
          const deletionErrors = [];
          for (const created of createdItems) {
            try {
              await db.deleteDocument(DATABASE_ID, ITEMS_COLLECTION_ID, created.$id);
            } catch (delErr) {
              deletionErrors.push(`Failed to delete item ${created.$id}: ${delErr.message}`);
            }
          }
          try {
            await db.deleteDocument(DATABASE_ID, PRESCRIPTIONS_COLLECTION_ID, prescriptionId);
          } catch (delErr) {
            deletionErrors.push(`Failed to delete parent prescription ${prescriptionId}: ${delErr.message}`);
          }
          if (claimCreated && claimDocId) {
            try {
              await db.deleteDocument(DATABASE_ID, CLAIMS_COLLECTION_ID, claimDocId);
            } catch (delErr) {
              deletionErrors.push(`Failed to release claim ${claimDocId}: ${delErr.message}`);
            }
          }

          if (deletionErrors.length > 0) {
            error(`Creation rollback encountered deletion failures: ${deletionErrors.join('; ')}`);
            return res.json({
              ok: false,
              error: `Item creation failed and cleanup encountered deletion errors: ${itemErr.message}`,
              deletionErrors,
            }, 500);
          }

          return res.json({ ok: false, error: `Item creation failed; prescription creation rolled back: ${itemErr.message}` }, 500);
        }

        log(`Prescription created: ${prescriptionId} for patient ${callerId} with ${createdItems.length} items`);
        return res.json({ ok: true, prescription: prescriptionDoc, items: createdItems }, 201);
      } catch (err) {
        error(`Error in create action: ${err.message}`);
        if (claimCreated && claimDocId) {
          try {
            await db.deleteDocument(DATABASE_ID, CLAIMS_COLLECTION_ID, claimDocId);
          } catch {}
        }
        return res.json({ ok: false, error: err.message }, 500);
      }
    }

    // -------------------------------------------------------------------------
    // 2. ACTION: ROUTE PRESCRIPTION (Assign to Verified Pharmacy with DB Mutex)
    // -------------------------------------------------------------------------
    if (action === 'route' || action === 'prescriptions.route') {
      const { prescription_id, pharmacy_id } = body;
      if (!prescription_id || !pharmacy_id) {
        return res.json({ ok: false, error: 'prescription_id and pharmacy_id are required' }, 400);
      }

      if (activeLocks.has(prescription_id)) {
        return res.json({ ok: false, error: 'Conflict: In-process operation already running for this prescription' }, 409);
      }
      activeLocks.add(prescription_id);

      let databaseLockAcquired = false;
      let lockDocId = null;
      let lockToken = null;
      const operationId = `op_route_${ID.unique()}`;

      try {
        // 1. Acquire database lock FIRST before reading and validating prescription
        try {
          const lockResult = await acquireDatabaseLock(prescription_id, callerId, operationId, 'routing');
          databaseLockAcquired = lockResult.acquired;
          lockDocId = lockResult.lockDocId;
          lockToken = lockResult.lockToken;
        } catch (lockErr) {
          return res.json({ ok: false, error: lockErr.message }, 409);
        }

        // 2. Read and validate prescription UNDER LOCK
        const existing = await db.getDocument(DATABASE_ID, PRESCRIPTIONS_COLLECTION_ID, prescription_id);
        const isOwner = existing.user_id === callerId;
        const isManagement = await verifyManagementAuthority(callerId);
        if (!isOwner && !isManagement) {
          return res.json({ ok: false, error: 'Forbidden: Caller not authorized to route prescription' }, 403);
        }

        if (!VALID_TRANSITIONS[existing.status]?.includes('routed')) {
          return res.json(
            { ok: false, error: `Invalid transition: cannot route prescription currently in '${existing.status}' status` },
            400
          );
        }

        // 3. Resolve destination pharmacy team under lock
        const { teamId: pharmacyTeamId } = await resolveAuthoritativePharmacyTeam(pharmacy_id);

        const targetPermissions = [
          Permission.read(Role.user(existing.user_id)),
          Permission.read(Role.team(MANAGEMENT_TEAM_ID)),
          Permission.read(Role.team(pharmacyTeamId)),
        ];

        const prevStatus = existing.status;
        const prevPharmacyId = existing.pharmacy_id || null;
        const prevPermissions = existing.$permissions || [
          Permission.read(Role.user(existing.user_id)),
          Permission.read(Role.team(MANAGEMENT_TEAM_ID)),
        ];

        const updatedPrescription = await db.updateDocument(
          DATABASE_ID,
          PRESCRIPTIONS_COLLECTION_ID,
          prescription_id,
          { status: 'routed', pharmacy_id },
          targetPermissions
        );

        const expectedParentState = {
          updatedAt: updatedPrescription.$updatedAt,
          pharmacyId: pharmacy_id,
        };

        const modifiedItems = [];
        try {
          const totalUpdated = await cascadeChildItemsAcl(
            prescription_id,
            targetPermissions,
            expectedParentState,
            modifiedItems
          );
          log(`Prescription ${prescription_id} routed to pharmacy ${pharmacy_id} (${totalUpdated} items cascaded)`);
          return res.json({ ok: true, prescription: updatedPrescription, itemsUpdated: totalUpdated, operationId });
        } catch (cascadeErr) {
          error(`Cascade failed during routing of ${prescription_id}: ${cascadeErr.message}. Executing rollback.`);

          let parentRollbackError = null;
          let parentQuarantineVerificationFailed = false;
          try {
            await db.updateDocument(
              DATABASE_ID,
              PRESCRIPTIONS_COLLECTION_ID,
              prescription_id,
              { status: prevStatus, pharmacy_id: prevPharmacyId },
              prevPermissions
            );
          } catch (pRbErr) {
            parentRollbackError = `Parent rollback failed: ${pRbErr.message}`;
            error(parentRollbackError);
            try {
              const qParent = await db.updateDocument(
                DATABASE_ID,
                PRESCRIPTIONS_COLLECTION_ID,
                prescription_id,
                { status: 'pending_review', pharmacy_id: null },
                [
                  Permission.read(Role.user(existing.user_id)),
                  Permission.read(Role.team(MANAGEMENT_TEAM_ID)),
                ]
              );
              if ((qParent.$permissions || []).some((p) => p.includes(`team:${pharmacyTeamId}`))) {
                parentQuarantineVerificationFailed = true;
              }
            } catch (qErr) {
              parentQuarantineVerificationFailed = true;
              error(`Parent quarantine update failed: ${qErr.message}`);
            }
          }

          const { childErrors, quarantineVerificationFailures } = modifiedItems.length > 0
            ? await rollbackChildItems(modifiedItems, pharmacyTeamId)
            : { childErrors: [], quarantineVerificationFailures: [] };

          const hasRollbackFailures = parentRollbackError !== null || childErrors.length > 0;
          const quarantineVerificationFailed = quarantineVerificationFailures.length > 0 || parentQuarantineVerificationFailed;
          const quarantineEnforced = hasRollbackFailures && !quarantineVerificationFailed;
          const quarantineFailed = quarantineVerificationFailed;
          const isConflict = cascadeErr.message.includes('Conflict:');

          if (hasRollbackFailures) {
            return res.json(
              {
                ok: false,
                error: `Routing failed and rollback encountered errors: ${cascadeErr.message}`,
                quarantineEnforced,
                quarantineFailed,
                quarantineVerificationFailures: quarantineVerificationFailures.length > 0 ? quarantineVerificationFailures : undefined,
                rollbackErrors: {
                  parent: parentRollbackError,
                  children: childErrors,
                },
              },
              500
            );
          }

          return res.json(
            { ok: false, error: `Failed to update permissions on child items: ${cascadeErr.message}` },
            isConflict ? 409 : 500
          );
        }
      } catch (err) {
        error(`Error in route action: ${err.message}`);
        return res.json({ ok: false, error: err.message }, 500);
      } finally {
        activeLocks.delete(prescription_id);
        if (databaseLockAcquired && lockDocId && lockToken) {
          await releaseDatabaseLock(lockDocId, lockToken);
        }
      }
    }

    // -------------------------------------------------------------------------
    // 3. ACTION: REASSIGN PHARMACY (Revoke Previous & Grant New Pharmacy)
    // -------------------------------------------------------------------------
    if (action === 'reassign' || action === 'prescriptions.reassign') {
      const { prescription_id, new_pharmacy_id } = body;
      if (!prescription_id || !new_pharmacy_id) {
        return res.json({ ok: false, error: 'prescription_id and new_pharmacy_id are required' }, 400);
      }

      if (activeLocks.has(prescription_id)) {
        return res.json({ ok: false, error: 'Conflict: In-process operation already running for this prescription' }, 409);
      }
      activeLocks.add(prescription_id);

      let databaseLockAcquired = false;
      let lockDocId = null;
      let lockToken = null;
      const operationId = `op_reassign_${ID.unique()}`;

      try {
        // 1. Acquire database lock FIRST before reading and validating prescription
        try {
          const lockResult = await acquireDatabaseLock(prescription_id, callerId, operationId, 'reassignment');
          databaseLockAcquired = lockResult.acquired;
          lockDocId = lockResult.lockDocId;
          lockToken = lockResult.lockToken;
        } catch (lockErr) {
          return res.json({ ok: false, error: lockErr.message }, 409);
        }

        // 2. Read and validate prescription UNDER LOCK
        const existing = await db.getDocument(DATABASE_ID, PRESCRIPTIONS_COLLECTION_ID, prescription_id);

        const isOwner = existing.user_id === callerId;
        const isManagement = await verifyManagementAuthority(callerId);

        let isAssignedPharmacy = false;
        if (existing.pharmacy_id) {
          try {
            const { teamId: existingTeamId } = await resolveAuthoritativePharmacyTeam(existing.pharmacy_id);
            isAssignedPharmacy = await verifyPharmacyAuthority(existingTeamId, callerId);
          } catch {
            isAssignedPharmacy = false;
          }
        }

        if (!isOwner && !isAssignedPharmacy && !isManagement) {
          return res.json({ ok: false, error: 'Forbidden: Caller not authorized to reassign prescription' }, 403);
        }

        if (!VALID_TRANSITIONS[existing.status]?.includes('reassigned')) {
          return res.json(
            {
              ok: false,
              error: `Invalid transition: cannot reassign prescription in terminal or non-reassignable status '${existing.status}'`,
            },
            400
          );
        }

        // 3. Resolve destination pharmacy team under lock
        const { teamId: newPharmacyTeamId } = await resolveAuthoritativePharmacyTeam(new_pharmacy_id);

        const targetPermissions = [
          Permission.read(Role.user(existing.user_id)),
          Permission.read(Role.team(MANAGEMENT_TEAM_ID)),
          Permission.read(Role.team(newPharmacyTeamId)),
        ];

        const prevStatus = existing.status;
        const prevPharmacyId = existing.pharmacy_id;
        const prevPermissions = existing.$permissions || [
          Permission.read(Role.user(existing.user_id)),
          Permission.read(Role.team(MANAGEMENT_TEAM_ID)),
        ];

        const updatedPrescription = await db.updateDocument(
          DATABASE_ID,
          PRESCRIPTIONS_COLLECTION_ID,
          prescription_id,
          { status: 'reassigned', pharmacy_id: new_pharmacy_id },
          targetPermissions
        );

        const expectedParentState = {
          updatedAt: updatedPrescription.$updatedAt,
          pharmacyId: new_pharmacy_id,
        };

        const modifiedItems = [];
        try {
          const totalUpdated = await cascadeChildItemsAcl(
            prescription_id,
            targetPermissions,
            expectedParentState,
            modifiedItems
          );
          log(`Prescription ${prescription_id} reassigned to ${new_pharmacy_id}. Old pharmacy revoked across ${totalUpdated} items.`);
          return res.json({ ok: true, prescription: updatedPrescription, itemsUpdated: totalUpdated, operationId });
        } catch (cascadeErr) {
          error(`Cascade failed during reassignment of ${prescription_id}: ${cascadeErr.message}. Executing rollback.`);

          let parentRollbackError = null;
          let parentQuarantineVerificationFailed = false;
          try {
            await db.updateDocument(
              DATABASE_ID,
              PRESCRIPTIONS_COLLECTION_ID,
              prescription_id,
              { status: prevStatus, pharmacy_id: prevPharmacyId },
              prevPermissions
            );
          } catch (pRbErr) {
            parentRollbackError = `Parent rollback failed: ${pRbErr.message}`;
            error(parentRollbackError);
            try {
              const qParent = await db.updateDocument(
                DATABASE_ID,
                PRESCRIPTIONS_COLLECTION_ID,
                prescription_id,
                { status: 'pending_review', pharmacy_id: null },
                [
                  Permission.read(Role.user(existing.user_id)),
                  Permission.read(Role.team(MANAGEMENT_TEAM_ID)),
                ]
              );
              if ((qParent.$permissions || []).some((p) => p.includes(`team:${newPharmacyTeamId}`))) {
                parentQuarantineVerificationFailed = true;
              }
            } catch (qErr) {
              parentQuarantineVerificationFailed = true;
              error(`Parent quarantine update failed: ${qErr.message}`);
            }
          }

          const { childErrors, quarantineVerificationFailures } = modifiedItems.length > 0
            ? await rollbackChildItems(modifiedItems, newPharmacyTeamId)
            : { childErrors: [], quarantineVerificationFailures: [] };

          const hasRollbackFailures = parentRollbackError !== null || childErrors.length > 0;
          const quarantineVerificationFailed = quarantineVerificationFailures.length > 0 || parentQuarantineVerificationFailed;
          const quarantineEnforced = hasRollbackFailures && !quarantineVerificationFailed;
          const quarantineFailed = quarantineVerificationFailed;
          const isConflict = cascadeErr.message.includes('Conflict:');

          if (hasRollbackFailures) {
            return res.json(
              {
                ok: false,
                error: `Reassignment failed and rollback encountered errors: ${cascadeErr.message}`,
                quarantineEnforced,
                quarantineFailed,
                quarantineVerificationFailures: quarantineVerificationFailures.length > 0 ? quarantineVerificationFailures : undefined,
                rollbackErrors: {
                  parent: parentRollbackError,
                  children: childErrors,
                },
              },
              500
            );
          }

          return res.json(
            { ok: false, error: `Failed to update child item permissions: ${cascadeErr.message}` },
            isConflict ? 409 : 500
          );
        }
      } catch (err) {
        error(`Error in reassign action: ${err.message}`);
        return res.json({ ok: false, error: err.message }, 500);
      } finally {
        activeLocks.delete(prescription_id);
        if (databaseLockAcquired && lockDocId && lockToken) {
          await releaseDatabaseLock(lockDocId, lockToken);
        }
      }
    }

    return res.json({ ok: false, error: `Unsupported action: '${action}'` }, 404);
  };
}

export default createPrescriptionHandler();
