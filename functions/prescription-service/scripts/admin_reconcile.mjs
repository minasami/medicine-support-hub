#!/usr/bin/env node
// scripts/admin_reconcile.mjs
// Authoritative Administrator Recovery Utility for Prescriptions stuck in transition_recovering
// Implements the procedures defined in docs/ADMIN_RECOVERY_RUNBOOK.md

import { Client, Databases, Teams, Query, Permission, Role } from 'node-appwrite';

export async function executeAdminReconciliation({
  databases,
  teams,
  env,
  adminUserId,
  prescriptionId,
  strategy = 'rollback', // 'rollback' | 'forward_commit'
  dryRun = true,
  log = console.log,
  error = console.error,
}) {
  const {
    DATABASE_ID,
    PRESCRIPTIONS_COLLECTION_ID = 'prescriptions',
    ITEMS_COLLECTION_ID = 'prescription_items',
    PHARMACIES_COLLECTION_ID = 'pharmacies',
    MANAGEMENT_TEAM_ID,
  } = env;

  if (!prescriptionId) {
    throw new Error('prescriptionId is required');
  }

  log(`[ADMIN_RECONCILE] Starting diagnostic inspection for prescription: ${prescriptionId}`);
  log(`[ADMIN_RECONCILE] Strategy: ${strategy.toUpperCase()} | Dry-run: ${dryRun}`);

  // 1. Authorization Verification (if teams client and adminUserId provided)
  if (teams && adminUserId && MANAGEMENT_TEAM_ID) {
    const memberships = await teams.listMemberships(MANAGEMENT_TEAM_ID, [
      Query.equal('userId', adminUserId),
    ]);
    const validMembership = memberships.memberships?.find(
      (m) => m.userId === adminUserId && m.confirm === true
    );
    if (!validMembership) {
      throw new Error(`User ${adminUserId} is not a confirmed member of management team ${MANAGEMENT_TEAM_ID}`);
    }
    const hasAdminRole = validMembership.roles?.some((r) =>
      ['admin', 'administrator', 'owner'].includes(String(r).toLowerCase())
    );
    if (!hasAdminRole) {
      throw new Error(`User ${adminUserId} lacks administrative role in management team (roles: ${validMembership.roles?.join(', ')})`);
    }
    log(`[ADMIN_RECONCILE] Admin authorization verified for user ${adminUserId}`);
  }

  // 2. Fetch Parent Prescription
  const parentRx = await databases.getDocument(DATABASE_ID, PRESCRIPTIONS_COLLECTION_ID, prescriptionId);
  let parentMeta = {};
  try { parentMeta = JSON.parse(parentRx.ai_parsed_json || '{}'); } catch {}

  const activeTxId = parentMeta.active_tx;
  if (!activeTxId) {
    log(`[ADMIN_RECONCILE] Prescription ${prescriptionId} does NOT have active_tx. It is not currently blocked.`);
    return { ok: true, message: 'Prescription is not blocked', unblocked: false };
  }

  // 3. Fetch Active Transition Document
  let txDoc = null;
  try {
    txDoc = await databases.getDocument(DATABASE_ID, PRESCRIPTIONS_COLLECTION_ID, activeTxId);
  } catch (err) {
    log(`[ADMIN_RECONCILE] WARNING: Active transition document ${activeTxId} could not be read: ${err.message}`);
  }

  let txMeta = {};
  if (txDoc) {
    try { txMeta = JSON.parse(txDoc.ai_parsed_json || '{}'); } catch {}
  }

  log(`[ADMIN_RECONCILE] Found active transition ${activeTxId} with status: '${txDoc?.status}'`);
  log(`[ADMIN_RECONCILE] Transition diagnostics: ${JSON.stringify({
    uncertain_outcome: txMeta.uncertain_outcome,
    recovery_failed: txMeta.recovery_failed,
    error: txMeta.error,
    parentRollbackError: txMeta.parentRollbackError,
    childErrors: txMeta.childErrors,
  })}`);

  // 4. Fetch Child Items & Audit Permissions
  const itemsList = await databases.listDocuments(DATABASE_ID, ITEMS_COLLECTION_ID, [
    Query.equal('prescription_id', prescriptionId),
  ]);
  const childItems = itemsList.documents || [];
  log(`[ADMIN_RECONCILE] Auditing ${childItems.length} child items...`);

  // 5. Plan Execution
  const patientUserId = parentRx.user_id;
  const safeBasePerms = [
    Permission.read(Role.user(patientUserId)),
    Permission.read(Role.team(MANAGEMENT_TEAM_ID)),
  ];

  if (strategy === 'rollback') {
    // STRATEGY A: Rollback & Release
    log(`[ADMIN_RECONCILE] Planning Rollback & Release:`);
    log(`  - Parent status -> 'pending_review', pharmacy_id -> null`);
    log(`  - Child items -> Strip unverified pharmacy ACLs, keep patient/admin access`);
    log(`  - Transition ${activeTxId} -> 'transition_aborted'`);
    log(`  - Parent active_tx -> null (UNLOCKED)`);

    if (dryRun) {
      log(`[ADMIN_RECONCILE] [DRY RUN] No changes applied.`);
      return { ok: true, dryRun: true, plannedStrategy: 'rollback' };
    }

    // Apply child item reconciliations
    for (const item of childItems) {
      await databases.updateDocument(
        DATABASE_ID,
        ITEMS_COLLECTION_ID,
        item.$id,
        {},
        safeBasePerms
      );
    }

    // Apply parent reconciliation
    const updatedParent = await databases.updateDocument(
      DATABASE_ID,
      PRESCRIPTIONS_COLLECTION_ID,
      prescriptionId,
      {
        status: 'pending_review',
        pharmacy_id: null,
        ai_parsed_json: JSON.stringify({
          ...parentMeta,
          active_tx: null, // CLEAR LOCK
          admin_resolution: {
            action: 'rollback_release',
            resolved_by: adminUserId,
            resolved_at: Date.now(),
          },
        }),
      },
      safeBasePerms
    );

    // Terminalize transition document
    if (txDoc) {
      await databases.updateDocument(
        DATABASE_ID,
        PRESCRIPTIONS_COLLECTION_ID,
        activeTxId,
        {
          status: 'transition_aborted',
          ai_parsed_json: JSON.stringify({
            ...txMeta,
            admin_resolved: true,
            resolution: 'rollback_release',
            resolved_by: adminUserId,
            resolved_at: Date.now(),
          }),
        }
      );
    }

    log(`[ADMIN_RECONCILE] Successfully unlocked prescription ${prescriptionId} via rollback_release.`);
    return { ok: true, unblocked: true, updatedParent, strategy: 'rollback' };

  } else if (strategy === 'forward_commit') {
    // STRATEGY B: Forward Reconcile & Complete
    const targetPharmacyId = txMeta.target_pharmacy_id || parentRx.pharmacy_id;
    if (!targetPharmacyId) {
      throw new Error('Cannot forward_commit: no target_pharmacy_id recorded');
    }

    // Verify target pharmacy
    const targetPharmacy = await databases.getDocument(DATABASE_ID, PHARMACIES_COLLECTION_ID, targetPharmacyId);
    if (!targetPharmacy.is_active || !targetPharmacy.team_id) {
      throw new Error(`Target pharmacy ${targetPharmacyId} is not active or lacks team_id`);
    }

    const targetPerms = [
      ...safeBasePerms,
      Permission.read(Role.team(targetPharmacy.team_id)),
      Permission.update(Role.team(targetPharmacy.team_id)),
    ];

    log(`[ADMIN_RECONCILE] Planning Forward Reconcile & Complete:`);
    log(`  - Parent status -> 'routed', pharmacy_id -> '${targetPharmacyId}'`);
    log(`  - Child items -> Apply team:${targetPharmacy.team_id} access`);
    log(`  - Transition ${activeTxId} -> 'transition_committed'`);
    log(`  - Parent active_tx -> null (UNLOCKED)`);

    if (dryRun) {
      log(`[ADMIN_RECONCILE] [DRY RUN] No changes applied.`);
      return { ok: true, dryRun: true, plannedStrategy: 'forward_commit' };
    }

    // Apply child item updates
    for (const item of childItems) {
      await databases.updateDocument(
        DATABASE_ID,
        ITEMS_COLLECTION_ID,
        item.$id,
        {},
        targetPerms
      );
    }

    // Apply parent update
    const updatedParent = await databases.updateDocument(
      DATABASE_ID,
      PRESCRIPTIONS_COLLECTION_ID,
      prescriptionId,
      {
        status: 'routed',
        pharmacy_id: targetPharmacyId,
        ai_parsed_json: JSON.stringify({
          ...parentMeta,
          active_tx: null, // CLEAR LOCK
          admin_resolution: {
            action: 'forward_complete',
            resolved_by: adminUserId,
            resolved_at: Date.now(),
          },
        }),
      },
      targetPerms
    );

    // Terminalize transition document
    if (txDoc) {
      await databases.updateDocument(
        DATABASE_ID,
        PRESCRIPTIONS_COLLECTION_ID,
        activeTxId,
        {
          status: 'transition_committed',
          ai_parsed_json: JSON.stringify({
            ...txMeta,
            admin_resolved: true,
            resolution: 'forward_complete',
            resolved_by: adminUserId,
            resolved_at: Date.now(),
          }),
        }
      );
    }

    log(`[ADMIN_RECONCILE] Successfully unlocked prescription ${prescriptionId} via forward_complete.`);
    return { ok: true, unblocked: true, updatedParent, strategy: 'forward_commit' };
  } else {
    throw new Error(`Unsupported strategy: ${strategy}`);
  }
}
