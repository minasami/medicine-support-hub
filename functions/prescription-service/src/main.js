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

    // Helper: Verify Management Authority (Requires confirmed membership + authorized role)
    // Fully paginated loop; checks administrator, admin, owner, manager. NEVER reads caller.prefs.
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

    // Helper: Verify Pharmacy Authority (Requires confirmed membership + pharmacist/admin role)
    // Fully paginated loop. NEVER reads caller.prefs.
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

    // Helper: Resolve Authoritative Pharmacy Team
    // Requires pharmacy document with strict boolean is_active === true and non-empty team_id
    // NEVER invents synthetic fallback teams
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

    // Helper: Fail-Closed Cascaded Child Item ACL Update with Concurrency Verification & Pagination
    async function cascadeChildItemsAcl(prescriptionId, targetPermissions, expectedParentState, modifiedItems = []) {
      let offset = 0;
      const limit = 50;
      let totalUpdated = 0;

      while (true) {
        // Multi-worker Concurrency Guard: Check parent document has not been altered or superseded by another worker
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
          // Record pre-update state for rollback BEFORE attempting update
          modifiedItems.push({ id: item.$id, prevPermissions: item.$permissions || [] });

          // Any failure throws immediately, triggering fail-closed parent rollback
          await db.updateDocument(DATABASE_ID, ITEMS_COLLECTION_ID, item.$id, {}, targetPermissions);
          totalUpdated++;
        }

        // Post-update verification: Ensure parent was not modified while items were being updated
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

    // Helper: Safe Rollback for Child Items (Ensures child restoration is tracked and fail-closed)
    async function rollbackChildItems(modifiedItems, targetTeamId) {
      const childErrors = [];
      for (const item of modifiedItems) {
        try {
          const currentItem = await db.getDocument(DATABASE_ID, ITEMS_COLLECTION_ID, item.id);
          // Only revert if this child still contains the target pharmacy permission
          const hasTargetGrant = currentItem.$permissions?.includes(`read("team:${targetTeamId}")`);
          if (hasTargetGrant) {
            await db.updateDocument(DATABASE_ID, ITEMS_COLLECTION_ID, item.id, {}, item.prevPermissions);
          }
        } catch (rbErr) {
          const msg = `Failed to revert item ${item.id}: ${rbErr.message}`;
          error(msg);
          childErrors.push(msg);
        }
      }
      return childErrors;
    }

    // -------------------------------------------------------------------------
    // 1. ACTION: CREATE PRESCRIPTION (Gateway Ingestion)
    // -------------------------------------------------------------------------
    if (action === 'create' || action === 'prescriptions.create') {
      try {
        const { items = [], image_id } = body;

        // Input Validation: Validate 100% of items before ANY database write
        if (!Array.isArray(items) || items.length === 0) {
          return res.json({ ok: false, error: 'Prescription must contain at least one valid medication item' }, 400);
        }

        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          if (!item || typeof item !== 'object' || !item.drug_name || typeof item.drug_name !== 'string' || !item.drug_name.trim()) {
            return res.json({ ok: false, error: `Item at index ${i} is missing required 'drug_name'` }, 400);
          }
        }

        // Exact Image Ownership Verification: Caller must possess delete permission (proves upload ownership)
        if (image_id) {
          try {
            const file = await storage.getFile(STORAGE_BUCKET_ID, image_id);
            const hasDeletePermission = file.$permissions?.includes(`delete("user:${callerId}")`);
            const hasReadPermission = file.$permissions?.includes(`read("user:${callerId}")`);
            if (!hasDeletePermission || !hasReadPermission) {
              return res.json(
                { ok: false, error: 'Forbidden: Caller does not own the referenced image; delete permission required' },
                403
              );
            }

            // Verify image is not already claimed by an existing prescription
            const existingClaim = await db.listDocuments(DATABASE_ID, PRESCRIPTIONS_COLLECTION_ID, [
              Query.equal('image_id', image_id),
              Query.limit(1),
            ]);
            if (existingClaim?.documents?.length > 0) {
              return res.json({ ok: false, error: 'Conflict: Referenced image is already linked to a prescription' }, 409);
            }
          } catch (err) {
            return res.json({ ok: false, error: `Invalid image reference: ${err.message}` }, 400);
          }
        }

        const prescriptionId = ID.unique();
        const initialStatus = 'pending_review';

        // Scoped Document ACLs: Patient Owner + Management Oversight ONLY
        const initialPermissions = [
          Permission.read(Role.user(callerId)),
          Permission.read(Role.team(MANAGEMENT_TEAM_ID)),
        ];

        // Create Parent Prescription
        const prescriptionDoc = await db.createDocument(
          DATABASE_ID,
          PRESCRIPTIONS_COLLECTION_ID,
          prescriptionId,
          {
            user_id: callerId, // Immune to caller forgery
            image_id: image_id || null,
            status: initialStatus, // Immune to forged status
            parse_source: 'client_service',
            confidence_score: 1.0,
          },
          initialPermissions
        );

        // Create Child Items with Fail-Closed Rollback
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
          // Rollback: Delete any created items and parent prescription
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
        return res.json({ ok: false, error: err.message }, 500);
      }
    }

    // -------------------------------------------------------------------------
    // 2. ACTION: ROUTE PRESCRIPTION (Assign to Verified Pharmacy)
    // -------------------------------------------------------------------------
    if (action === 'route' || action === 'prescriptions.route') {
      const { prescription_id, pharmacy_id } = body;
      if (!prescription_id || !pharmacy_id) {
        return res.json({ ok: false, error: 'prescription_id and pharmacy_id are required' }, 400);
      }

      // Concurrency Guard: Intra-process lock
      if (activeLocks.has(prescription_id)) {
        return res.json({ ok: false, error: 'Conflict: Operation already in progress for this prescription' }, 409);
      }
      activeLocks.add(prescription_id);

      try {
        const existing = await db.getDocument(DATABASE_ID, PRESCRIPTIONS_COLLECTION_ID, prescription_id);

        // 1. Authorize FIRST (Prevents Information Disclosure of status)
        const isOwner = existing.user_id === callerId;
        const isManagement = await verifyManagementAuthority(callerId);
        if (!isOwner && !isManagement) {
          return res.json({ ok: false, error: 'Forbidden: Caller not authorized to route prescription' }, 403);
        }

        // 2. State Machine Guard
        if (!VALID_TRANSITIONS[existing.status]?.includes('routed')) {
          return res.json(
            { ok: false, error: `Invalid transition: cannot route prescription currently in '${existing.status}' status` },
            400
          );
        }

        // 3. Authoritative Destination Validation
        const { teamId: pharmacyTeamId } = await resolveAuthoritativePharmacyTeam(pharmacy_id);

        const targetPermissions = [
          Permission.read(Role.user(existing.user_id)),
          Permission.read(Role.team(MANAGEMENT_TEAM_ID)),
          Permission.read(Role.team(pharmacyTeamId)),
        ];

        // Save previous state for rollback
        const prevStatus = existing.status;
        const prevPharmacyId = existing.pharmacy_id || null;
        const prevPermissions = existing.$permissions || [
          Permission.read(Role.user(existing.user_id)),
          Permission.read(Role.team(MANAGEMENT_TEAM_ID)),
        ];

        // Update Parent Prescription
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

        // Cascade to Child Items with Multi-Worker Safe Rollback
        const modifiedItems = [];
        try {
          const totalUpdated = await cascadeChildItemsAcl(
            prescription_id,
            targetPermissions,
            expectedParentState,
            modifiedItems
          );
          log(`Prescription ${prescription_id} routed to pharmacy ${pharmacy_id} (${totalUpdated} items cascaded)`);
          return res.json({ ok: true, prescription: updatedPrescription, itemsUpdated: totalUpdated });
        } catch (cascadeErr) {
          error(`Cascade failed during routing of ${prescription_id}: ${cascadeErr.message}. Executing rollback.`);

          let parentRollbackError = null;
          try {
            // Concurrency check before parent rollback: Only restore if parent has not been superseded by another worker
            const currentParent = await db.getDocument(DATABASE_ID, PRESCRIPTIONS_COLLECTION_ID, prescription_id);
            if (
              currentParent.$updatedAt === expectedParentState.updatedAt &&
              currentParent.pharmacy_id === expectedParentState.pharmacyId
            ) {
              await db.updateDocument(
                DATABASE_ID,
                PRESCRIPTIONS_COLLECTION_ID,
                prescription_id,
                { status: prevStatus, pharmacy_id: prevPharmacyId },
                prevPermissions
              );
            } else {
              error(`Concurrency alert: Skipping parent rollback for ${prescription_id} as it was superseded by another worker`);
            }
          } catch (pRbErr) {
            parentRollbackError = `Parent rollback failed: ${pRbErr.message}`;
            error(parentRollbackError);
          }

          // Always attempt child rollback, even if parent rollback encountered errors
          let childRollbackErrors = [];
          if (modifiedItems.length > 0) {
            childRollbackErrors = await rollbackChildItems(modifiedItems, pharmacyTeamId);
          }

          const hasRollbackFailures = parentRollbackError !== null || childRollbackErrors.length > 0;
          const isConflict = cascadeErr.message.includes('Conflict:');

          if (hasRollbackFailures) {
            return res.json(
              {
                ok: false,
                error: `Routing failed and rollback encountered errors: ${cascadeErr.message}`,
                rollbackErrors: {
                  parent: parentRollbackError,
                  children: childRollbackErrors,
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

      // Concurrency Guard: Intra-process lock
      if (activeLocks.has(prescription_id)) {
        return res.json({ ok: false, error: 'Conflict: Operation already in progress for this prescription' }, 409);
      }
      activeLocks.add(prescription_id);

      try {
        const existing = await db.getDocument(DATABASE_ID, PRESCRIPTIONS_COLLECTION_ID, prescription_id);

        // 1. Authorize FIRST (Prevents Information Disclosure of status)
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

        // 2. State Machine Guard (Strictly Enforced; rejects terminal states like 'dispensed' or 'cancelled')
        if (!VALID_TRANSITIONS[existing.status]?.includes('reassigned')) {
          return res.json(
            {
              ok: false,
              error: `Invalid transition: cannot reassign prescription in terminal or non-reassignable status '${existing.status}'`,
            },
            400
          );
        }

        // 3. Authoritative Destination Validation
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

        // Update Parent Prescription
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

        // Cascade to Child Items with Multi-Worker Safe Rollback
        const modifiedItems = [];
        try {
          const totalUpdated = await cascadeChildItemsAcl(
            prescription_id,
            targetPermissions,
            expectedParentState,
            modifiedItems
          );
          log(`Prescription ${prescription_id} reassigned to ${new_pharmacy_id}. Old pharmacy revoked across ${totalUpdated} items.`);
          return res.json({ ok: true, prescription: updatedPrescription, itemsUpdated: totalUpdated });
        } catch (cascadeErr) {
          error(`Cascade failed during reassignment of ${prescription_id}: ${cascadeErr.message}. Executing rollback.`);

          let parentRollbackError = null;
          try {
            // Concurrency check before parent rollback: Only restore if parent has not been superseded by another worker
            const currentParent = await db.getDocument(DATABASE_ID, PRESCRIPTIONS_COLLECTION_ID, prescription_id);
            if (
              currentParent.$updatedAt === expectedParentState.updatedAt &&
              currentParent.pharmacy_id === expectedParentState.pharmacyId
            ) {
              await db.updateDocument(
                DATABASE_ID,
                PRESCRIPTIONS_COLLECTION_ID,
                prescription_id,
                { status: prevStatus, pharmacy_id: prevPharmacyId },
                prevPermissions
              );
            } else {
              error(`Concurrency alert: Skipping parent rollback for ${prescription_id} as it was superseded by another worker`);
            }
          } catch (pRbErr) {
            parentRollbackError = `Parent rollback failed: ${pRbErr.message}`;
            error(parentRollbackError);
          }

          // Always attempt child rollback, even if parent rollback encountered errors
          let childRollbackErrors = [];
          if (modifiedItems.length > 0) {
            childRollbackErrors = await rollbackChildItems(modifiedItems, newPharmacyTeamId);
          }

          const hasRollbackFailures = parentRollbackError !== null || childRollbackErrors.length > 0;
          const isConflict = cascadeErr.message.includes('Conflict:');

          if (hasRollbackFailures) {
            return res.json(
              {
                ok: false,
                error: `Reassignment failed and rollback encountered errors: ${cascadeErr.message}`,
                rollbackErrors: {
                  parent: parentRollbackError,
                  children: childRollbackErrors,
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
      }
    }

    return res.json({ ok: false, error: `Unsupported action: '${action}'` }, 404);
  };
}

// Default export adheres to Appwrite Functions runtime interface
export default createPrescriptionHandler();
