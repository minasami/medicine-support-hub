# Administrator Runbook: Resolving Prescriptions in `transition_recovering`

## 1. Context & Purpose

The **Hardened Prescription Service** enforces database-level state machine coordination using monotonic versioned transitions (`tx_<rxId>_v<N>`). 

When an operation (such as routing or reassignment) encounters an uncertain database write outcome (e.g. database network timeout) or an unsuccessful recovery (e.g. partial child item restoration failure or quarantine failure), the service intentionally locks the coordination state into `transition_recovering`.

### The Dual Requirement:
1. **Safety Guarantee (Consistency)**: While in `transition_recovering`, any subsequent routing, reassignment, or state-change request from any worker is strictly rejected with **HTTP 409 Conflict**. This prevents competing workers from executing uncoordinated writes, overwriting in-flight states, or causing split-brain pharmacy permissions.
2. **Liveness Guarantee (Patient Care)**: Because coordination remains blocking, the patient's prescription request cannot proceed until an authorized administrator inspects the incident, reconciles any permission anomalies, and releases the coordination lock.

This runbook defines the authoritative standard operating procedure (SOP) for administrators to safely inspect, audit, and resolve prescriptions blocked in `transition_recovering`.

---

## 2. Safety Invariants & Rules of Engagement

1. **Authorization**: Only confirmed members of the Appwrite Management Team (`MANAGEMENT_TEAM_ID`) with an authorized administrative role (`Administrator` or `Owner`) are permitted to execute recovery resolutions.
2. **Never Delete Transition Documents**: Do NOT delete `tx_<rxId>_v<N>` documents. Deleting transition documents introduces TOCTOU recreation races across independent workers. Transitions must transition to terminal statuses (`transition_committed` or `transition_aborted`).
3. **Audit Child Items Before Releasing**: Never release a prescription lock without verifying the ACLs on all child items (`prescription_items`). If a prior worker updated 2 out of 5 items to a destination pharmacy before failing, releasing without reconciling child ACLs leaves orphan visibility.
4. **Audit Logging**: Every administrative intervention must record the administrator's User ID, timestamp, prior state, and resolution rationale in the transition document's `ai_parsed_json`.

---

## 3. Incident Triage & Diagnostic Audit

When an alert or patient support ticket indicates an HTTP 409 Conflict with `"is transition_recovering"`:

### Step 1: Retrieve the Active Transition Document
Query the `prescriptions` collection for the transition document referenced in the error message (e.g., `tx_rx_123_v2`):
```javascript
const txDoc = await databases.getDocument(DATABASE_ID, PRESCRIPTIONS_COLLECTION, txDocId);
const txMeta = JSON.parse(txDoc.ai_parsed_json || '{}');
```

Inspect the diagnostic fields:
- `txMeta.uncertain_outcome`: If `true`, a write timed out on the database server.
- `txMeta.parentRollbackError`: Error message if restoring the parent prescription failed.
- `txMeta.childErrors`: Array of item IDs and errors where child ACL rollback failed.
- `txMeta.quarantineFailed`: If `true`, failsafe quarantine permissions could not be written.
- `txMeta.expected_version` & `txMeta.target_pharmacy_id`: The intended target state.

### Step 2: Retrieve the Parent Prescription
```javascript
const rxDoc = await databases.getDocument(DATABASE_ID, PRESCRIPTIONS_COLLECTION, rxId);
const rxMeta = JSON.parse(rxDoc.ai_parsed_json || '{}');
```
Check:
- `rxDoc.status`: Is it `pending_review`, `routed`, etc.?
- `rxDoc.pharmacy_id`: Is it set to the old pharmacy, new pharmacy, or null?
- `rxMeta.version`: Current version number.
- `rxMeta.active_tx`: Must match `txDocId`.

### Step 3: Retrieve All Child Items & Audit Permissions
```javascript
const items = await databases.listDocuments(DATABASE_ID, ITEMS_COLLECTION, [
  Query.equal('prescription_id', rxId),
]);
```
For each item, inspect `$permissions`:
- Identify which pharmacy team (`team:team_pharm_<id>`) holds read access.
- Check for inconsistency: Are some items assigned to Pharmacy A while others are assigned to Pharmacy B?

---

## 4. Resolution Strategies

An administrator must choose one of two deterministic resolution strategies:

### Strategy A: Rollback & Release (Revert to Prior Safe State)
**When to use**: The operation failed midway, target pharmacy access is incomplete, or the transition encountered irrecoverable validation errors. The goal is to revert the prescription safely to its pre-operation state (or `pending_review`) and allow standard processing to resume.

1. **Reconcile Child Items**:
   - For every child item in `items`:
   - Remove any permissions granting access to the failed destination pharmacy (`team:team_dest`).
   - Ensure the item permissions match the pre-transition state (e.g. read access for patient and prior authorized pharmacy, or patient only if reverting to `pending_review`).
   ```javascript
   await databases.updateDocument(DATABASE_ID, ITEMS_COLLECTION, item.$id, {}, safePermissions);
   ```

2. **Reconcile Parent Prescription**:
   - Set status to previous status (e.g. `pending_review` or prior routed status).
   - Set `pharmacy_id` to prior pharmacy (or `null`).
   - Clear `active_tx` to release coordination lock:
   ```javascript
   await databases.updateDocument(
     DATABASE_ID,
     PRESCRIPTIONS_COLLECTION,
     rxId,
     {
       status: 'pending_review',
       pharmacy_id: null,
       ai_parsed_json: JSON.stringify({
         ...rxMeta,
         active_tx: null, // UNLOCK
         admin_resolution: {
           action: 'rollback_release',
           resolved_by: adminUserId,
           resolved_at: Date.now(),
           reason: 'Admin reconciled failed recovery: child ACLs restored to patient-only',
         },
       }),
     },
     safeParentPermissions
   );
   ```

3. **Terminalize Transition Document**:
   - Update transition document status to `transition_aborted`:
   ```javascript
   await databases.updateDocument(
     DATABASE_ID,
     PRESCRIPTIONS_COLLECTION,
     txDocId,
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
   ```

---

### Strategy B: Forward Reconcile & Complete (Complete Transition)
**When to use**: The parent prescription was successfully updated to the destination pharmacy, but a transient network failure interrupted updating child items. The destination pharmacy is valid and active, and the clinical intent is to complete the assignment.

1. **Complete Child Item Cascade**:
   - Ensure destination pharmacy team (`team:team_dest`) has read permissions on all child items.
   - Revoke previous pharmacy team permissions on all child items.
   ```javascript
   await databases.updateDocument(DATABASE_ID, ITEMS_COLLECTION, item.$id, {}, targetPermissions);
   ```

2. **Reconcile Parent Prescription**:
   - Ensure parent `pharmacy_id` is set to `targetPharmacyId` and status is `'routed'`.
   - Clear `active_tx` to release coordination lock:
   ```javascript
   await databases.updateDocument(
     DATABASE_ID,
     PRESCRIPTIONS_COLLECTION,
     rxId,
     {
       status: 'routed',
       pharmacy_id: targetPharmacyId,
       ai_parsed_json: JSON.stringify({
         ...rxMeta,
         version: txMeta.to_version || rxMeta.version,
         active_tx: null, // UNLOCK
         admin_resolution: {
           action: 'forward_complete',
           resolved_by: adminUserId,
           resolved_at: Date.now(),
           reason: 'Admin forward-reconciled child items to destination pharmacy',
         },
       }),
     },
     targetParentPermissions
   );
   ```

3. **Terminalize Transition Document**:
   - Update transition document status to `transition_committed`:
   ```javascript
   await databases.updateDocument(
     DATABASE_ID,
     PRESCRIPTIONS_COLLECTION,
     txDocId,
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
   ```

---

## 5. Verification & Health Audit

After applying Strategy A or B:
1. Verify that `active_tx` on the prescription is `null`.
2. Verify that the transition document is in `transition_aborted` or `transition_committed`.
3. Verify that all child items have uniform, consistent pharmacy permissions matching the parent.
4. Execute a dry-run test: a subsequent `/route` or `/reassign` request must no longer return 409 Conflict.
