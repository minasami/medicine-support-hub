# Administrator Runbook: Resolving Prescriptions in `transition_recovering`

## 1. Context & Purpose

The **Hardened Prescription Service** enforces database-level state machine coordination using monotonic versioned transitions (`tx_<rxId>_v<N>`).

When an operation (routing or reassignment) encounters an uncertain database write outcome (e.g., database network timeout) or an unsuccessful recovery (e.g., child item rollback or quarantine failure), the service intentionally locks the coordination state into `transition_recovering`.

### The Dual Requirement:
1. **Safety Guarantee (Consistency)**: While in `transition_recovering`, any subsequent routing, reassignment, or state-change request from any worker is strictly rejected with **HTTP 409 Conflict**. This prevents competing workers from executing uncoordinated writes, overwriting in-flight states, or causing split-brain pharmacy permissions.
2. **Liveness Guarantee (Patient Care)**: Because coordination remains blocking, the patient's prescription request cannot proceed until an authorized administrator inspects the incident, reconciles any permission anomalies, and releases the coordination lock.

This runbook defines the authoritative operational protocol for administrators to safely inspect, audit, and resolve prescriptions blocked in `transition_recovering`.

---

## 2. Core Safety Invariants

Any administrative intervention—whether manual via console or automated—must strictly adhere to these five security invariants:

### Invariant 1: No Direct Pharmacy Write Permissions
* **Rule**: Pharmacies must NEVER be granted `update` permissions on prescriptions or child items (`update("team:…")`).
* **Rationale**: All mutations must be mediated exclusively by the hardened prescription service backend. Granting direct update permissions to pharmacy teams bypasses backend state machine transitions, audit logging, and role verification. Destination pharmacies receive read-only visibility (`read("team:pharm_team_<id>")`).

### Invariant 2: Mandatory Authenticated Operator Verification
* **Rule**: Administrative authority cannot be asserted by supplying an arbitrary user ID string (`adminUserId`).
* **Rationale**: The operator must authenticate cryptographically against Appwrite via an active session (`account.get()`). The authenticated user ID returned by the identity provider must then be verified as a confirmed member (`confirm === true`) of `MANAGEMENT_TEAM_ID` holding an authorized role (`Administrator` or `Owner`). Missing session, missing management team configuration, or unconfirmed membership must unconditionally abort the procedure.

### Invariant 3: Halt Immediately on Unknown Coordination State
* **Rule**: If the active transition document (`tx_<rxId>_v<N>`) cannot be read from the database, administrative recovery MUST HALT immediately.
* **Rationale**: Continuing when the transition document cannot be read reintroduces the unknown-coordination vulnerability. An administrator cannot determine whether an interrupted write actually committed or what epoch is active without reading the transition record.

### Invariant 4: Exhaustive Pagination of Child Records
* **Rule**: When auditing or updating child item permissions, the operator must iterate through all pages of the `prescription_items` collection until exhaustion.
* **Rationale**: Appwrite list queries return paged subsets (default limit 25, max 50/100). Updating only the first page leaves records beyond page 1 with incorrect, orphaned pharmacy permissions, leaking patient data.

### Invariant 5: Monotonic Version Fencing & Ordered Finalization
* **Rule**: The administrator must monotonically advance the parent version (`nextVersion = parentMeta.version + 1`) to fence out any delayed writes from the prior worker.
* **Rule**: `active_tx` must NEVER be cleared before child items and the transition document are completely reconciled and finalized.
* **Rationale**: If `active_tx` is cleared prematurely while the prior worker's delayed write or a competing administrator's operation is in-flight, split-brain state occurs. Monotonic version advancement ensures that if a delayed write from the failed worker lands later on the database, it is rejected by the database fencing check (`parent.version > workerVersion`).

---

## 3. Incident Triage & Diagnostic Audit

When an alert or patient support ticket indicates an HTTP 409 Conflict with `"is transition_recovering"`:

### Step 1: Authenticate Operator
Verify the active operator identity and management team membership:
```javascript
const operator = await account.get(); // Cryptographic session proof
const memberships = await teams.listMemberships(MANAGEMENT_TEAM_ID, [
  Query.equal('userId', operator.$id),
]);
const validMembership = memberships.memberships?.find(
  (m) => m.userId === operator.$id && m.confirm === true
);
if (!validMembership || !validMembership.roles?.some(r => ['admin', 'administrator', 'owner'].includes(r.toLowerCase()))) {
  throw new Error('Unauthorized: Operator lacks confirmed administrative role');
}
```

### Step 2: Retrieve the Active Transition Document
Query the `prescriptions` collection for the transition document referenced in the error message (e.g., `tx_rx_123_v2`):
```javascript
// HALT IMMEDIATELY IF THIS THROWS
const txDoc = await databases.getDocument(DATABASE_ID, PRESCRIPTIONS_COLLECTION, txDocId);
const txMeta = JSON.parse(txDoc.ai_parsed_json || '{}');
```
Inspect diagnostic metadata:
- `txMeta.uncertain_outcome`: Did a parent update time out on the database server?
- `txMeta.parentRollbackError`: Did parent restoration fail?
- `txMeta.childErrors`: Did any child items fail to restore?
- `txMeta.quarantineFailed`: Did security quarantine fail?
- `txMeta.target_pharmacy_id`: Intended destination pharmacy.

### Step 3: Retrieve Parent Prescription & Monotonic Version
```javascript
const parentRx = await databases.getDocument(DATABASE_ID, PRESCRIPTIONS_COLLECTION, rxId);
const parentMeta = JSON.parse(parentRx.ai_parsed_json || '{}');
if (parentMeta.active_tx !== txDocId) {
  throw new Error(`Conflict: Parent active_tx (${parentMeta.active_tx}) does not match transition (${txDocId})`);
}
```

### Step 4: Exhaustively Fetch All Child Items
```javascript
const allItems = [];
let offset = 0;
const limit = 50;

while (true) {
  const page = await databases.listDocuments(DATABASE_ID, ITEMS_COLLECTION, [
    Query.equal('prescription_id', rxId),
    Query.limit(limit),
    Query.offset(offset),
  ]);
  allItems.push(...(page.documents || []));
  if ((page.documents || []).length < limit) break;
  offset += limit;
}
```

---

## 4. Safe Resolution Strategies

### Strategy A: Rollback & Release (Revert to Safe State)
**When to use**: The operation failed midway, destination pharmacy assignment is incomplete or invalid, and the prescription should revert to `pending_review` (or prior verified pharmacy) with patient-only access.

1. **Calculate Fencing Version**:
   ```javascript
   const nextFencingVersion = (parentMeta.version || 1) + 1;
   ```
2. **Reconcile All Child Items (Exhaustive Pages)**:
   For every item in `allItems`, strip destination pharmacy permissions and enforce base permissions:
   ```javascript
   const safeItemPerms = [
     Permission.read(Role.user(parentRx.user_id)),
     Permission.read(Role.team(MANAGEMENT_TEAM_ID)),
   ];
   for (const item of allItems) {
     await databases.updateDocument(DATABASE_ID, ITEMS_COLLECTION, item.$id, {}, safeItemPerms);
   }
   ```
3. **Reconcile Parent Prescription**:
   Set `status: 'pending_review'`, `pharmacy_id: null`, advance `version: nextFencingVersion`, and record audit trail:
   ```javascript
   const safeParentPerms = [
     Permission.read(Role.user(parentRx.user_id)),
     Permission.read(Role.team(MANAGEMENT_TEAM_ID)),
   ];
   await databases.updateDocument(
     DATABASE_ID,
     PRESCRIPTIONS_COLLECTION,
     rxId,
     {
       status: 'pending_review',
       pharmacy_id: null,
       ai_parsed_json: JSON.stringify({
         ...parentMeta,
         version: nextFencingVersion, // MONOTONIC FENCING
         active_tx: null,             // RELEASE LOCK ONLY AFTER ITEMS RECONCILED
         admin_resolution: {
           action: 'rollback_release',
           resolved_by: operator.$id,
           resolved_at: Date.now(),
           prior_transition: txDocId,
         },
       }),
     },
     safeParentPerms
   );
   ```
4. **Finalize Transition Document**:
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
         resolved_by: operator.$id,
         resolved_at: Date.now(),
       }),
     }
   );
   ```

---

### Strategy B: Forward Reconcile & Complete
**When to use**: The parent prescription was successfully assigned to a verified, active pharmacy, but child item cascading was interrupted by a transient network error.

1. **Verify Target Pharmacy**:
   ```javascript
   const targetPharmDoc = await databases.getDocument(DATABASE_ID, PHARMACIES_COLLECTION, targetPharmacyId);
   if (!targetPharmDoc.is_active || !targetPharmDoc.team_id) {
     throw new Error('Destination pharmacy is inactive or unmapped; forward completion prohibited');
   }
   ```
2. **Calculate Fencing Version**:
   ```javascript
   const nextFencingVersion = (parentMeta.version || 1) + 1;
   ```
3. **Cascade Target Read Permissions Across All Child Items (Exhaustive Pages)**:
   ```javascript
   // STRICT: READ ONLY FOR PHARMACY TEAM - NEVER GRANT UPDATE!
   const targetItemPerms = [
     Permission.read(Role.user(parentRx.user_id)),
     Permission.read(Role.team(MANAGEMENT_TEAM_ID)),
     Permission.read(Role.team(targetPharmDoc.team_id)), // READ ONLY
   ];
   for (const item of allItems) {
     await databases.updateDocument(DATABASE_ID, ITEMS_COLLECTION, item.$id, {}, targetItemPerms);
   }
   ```
4. **Reconcile Parent Prescription**:
   ```javascript
   const targetParentPerms = [
     Permission.read(Role.user(parentRx.user_id)),
     Permission.read(Role.team(MANAGEMENT_TEAM_ID)),
     Permission.read(Role.team(targetPharmDoc.team_id)), // READ ONLY
   ];
   await databases.updateDocument(
     DATABASE_ID,
     PRESCRIPTIONS_COLLECTION,
     rxId,
     {
       status: 'routed',
       pharmacy_id: targetPharmacyId,
       ai_parsed_json: JSON.stringify({
         ...parentMeta,
         version: nextFencingVersion, // MONOTONIC FENCING
         active_tx: null,             // RELEASE LOCK ONLY AFTER ITEMS RECONCILED
         admin_resolution: {
           action: 'forward_complete',
           resolved_by: operator.$id,
           resolved_at: Date.now(),
           prior_transition: txDocId,
         },
       }),
     },
     targetParentPerms
   );
   ```
5. **Finalize Transition Document**:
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
         resolved_by: operator.$id,
         resolved_at: Date.now(),
       }),
     }
   );
   ```

---

## 5. Post-Resolution Verification Checklist

* [ ] `active_tx` on parent prescription is verified `null`.
* [ ] Transition document is in terminal status (`transition_aborted` or `transition_committed`).
* [ ] Parent `version` has been monotonically incremented to fence out older workers.
* [ ] All child items across all pages have verified uniform permissions matching the parent.
* [ ] No pharmacy team holds `update` permission on any prescription or child item.
* [ ] Audit metadata includes operator ID, timestamp, and action.
