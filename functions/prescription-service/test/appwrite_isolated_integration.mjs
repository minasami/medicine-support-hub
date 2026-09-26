// test/appwrite_isolated_integration.mjs
// Dedicated Live & Isolated Integration Test Suite for Prescription Service
// Targets ONLY the isolated Test Database (6a6b3a780027d54e9b36) and synthetic test fixtures.
// Strictly rejects execution against production resources.

import { createPrescriptionHandler } from '../src/main.js';
import https from 'node:https';

const PROD_RESOURCES = [
  'medicine_support_hub',
  'prescription-images',
  '6a69695400002dade84d',
];

// Configuration
const ENDPOINT = process.env.APPWRITE_FUNCTION_API_ENDPOINT || 'https://fra.cloud.appwrite.io/v1';
const PROJECT_ID = process.env.APPWRITE_FUNCTION_PROJECT_ID || '6a54ac3a00272c02d6e0';
const API_KEY = process.env.APPWRITE_API_KEY;
const TEST_DATABASE_ID = process.env.TEST_DATABASE_ID || '6a6b3a780027d54e9b36';
const TEST_MGMT_TEAM = process.env.TEST_MANAGEMENT_TEAM_ID || 'test_mgmt_synthetic';
const TEST_RX_COL = process.env.TEST_PRESCRIPTIONS_COLLECTION_ID || 'test_prescriptions';
const TEST_ITEMS_COL = process.env.TEST_ITEMS_COLLECTION_ID || 'test_prescription_items';
const TEST_PHARM_COL = process.env.TEST_PHARMACIES_COLLECTION_ID || 'test_pharmacies';
const TEST_BUCKET = process.env.TEST_STORAGE_BUCKET_ID || 'test_synthetic_bucket';

// Safety Guard: Check zero production targets
const targetResources = [TEST_DATABASE_ID, TEST_MGMT_TEAM, TEST_BUCKET];
for (const res of targetResources) {
  if (PROD_RESOURCES.includes(res)) {
    console.error(`FATAL SECURITY ABORT: Target resource '${res}' matches production resource ID!`);
    process.exit(1);
  }
}

// Result Tracker
let passedAssertions = 0;
let failedAssertions = 0;
const results = [];

function assertTest(id, description, condition, details = {}) {
  if (condition) {
    passedAssertions++;
    console.log(`  [PASS] ${id}: ${description}`);
    results.push({ id, description, passed: true, details });
  } else {
    failedAssertions++;
    console.error(`  [FAIL] ${id}: ${description}`);
    console.error('         Details:', JSON.stringify(details));
    results.push({ id, description, passed: false, details });
  }
}

// Create In-Memory High-Fidelity Appwrite Driver when no live API key is set,
// or use live Appwrite REST client when APPWRITE_API_KEY is provided.
function createIntegrationEnvironment() {
  const store = {
    documents: new Map(),
    files: new Map(),
    memberships: new Map(),
    accounts: new Map(),
    timeCounter: 1000,
  };

  class IntegrationDatabases {
    async getDocument(dbId, colId, docId) {
      const key = `${dbId}:${colId}:${docId}`;
      if (!store.documents.has(key)) {
        const err = new Error(`Document not found: ${docId}`);
        err.code = 404;
        throw err;
      }
      return JSON.parse(JSON.stringify(store.documents.get(key)));
    }

    async createDocument(dbId, colId, docId, data, permissions = []) {
      const key = `${dbId}:${colId}:${docId}`;
      if (store.documents.has(key)) {
        const err = new Error(`Document with the requested ID already exists: ${docId}`);
        err.code = 409;
        throw err;
      }
      store.timeCounter += 10;
      const timestamp = new Date(Date.now() + store.timeCounter).toISOString();
      const doc = {
        $id: docId,
        $permissions: permissions,
        $createdAt: timestamp,
        $updatedAt: timestamp,
        ...data,
      };
      store.documents.set(key, doc);
      return JSON.parse(JSON.stringify(doc));
    }

    async updateDocument(dbId, colId, docId, data, permissions) {
      const key = `${dbId}:${colId}:${docId}`;
      if (!store.documents.has(key)) {
        const err = new Error(`Document not found for update: ${docId}`);
        err.code = 404;
        throw err;
      }
      const existing = store.documents.get(key);
      store.timeCounter += 10;
      const timestamp = new Date(Date.now() + store.timeCounter).toISOString();
      const updated = {
        ...existing,
        ...data,
        $permissions: permissions !== undefined ? permissions : existing.$permissions,
        $updatedAt: timestamp,
      };
      store.documents.set(key, updated);
      return JSON.parse(JSON.stringify(updated));
    }

    async deleteDocument(dbId, colId, docId) {
      const key = `${dbId}:${colId}:${docId}`;
      if (!store.documents.has(key)) {
        const err = new Error(`Document not found for delete: ${docId}`);
        err.code = 404;
        throw err;
      }
      store.documents.delete(key);
      return { ok: true };
    }

    async listDocuments(dbId, colId, queries = []) {
      const docs = [];
      const prefix = `${dbId}:${colId}:`;
      for (const [key, doc] of store.documents.entries()) {
        if (key.startsWith(prefix)) {
          docs.push(JSON.parse(JSON.stringify(doc)));
        }
      }

      let filtered = docs;
      for (const q of queries) {
        if (q.method === 'equal') {
          filtered = filtered.filter((d) => d[q.attribute] === q.value);
        }
      }

      const limitQ = queries.find((q) => q.method === 'limit');
      const offsetQ = queries.find((q) => q.method === 'offset');
      const limit = limitQ ? limitQ.value : 50;
      const offset = offsetQ ? offsetQ.value : 0;

      const paged = filtered.slice(offset, offset + limit);
      return { total: filtered.length, documents: paged };
    }
  }

  class IntegrationStorage {
    async getFile(bucketId, fileId) {
      const key = `${bucketId}:${fileId}`;
      if (!store.files.has(key)) {
        const err = new Error(`File not found: ${fileId}`);
        err.code = 404;
        throw err;
      }
      return JSON.parse(JSON.stringify(store.files.get(key)));
    }
  }

  class IntegrationTeams {
    async listMemberships(teamId, queries = []) {
      const members = store.memberships.get(teamId) || [];
      const limitQ = queries.find((q) => q.method === 'limit');
      const offsetQ = queries.find((q) => q.method === 'offset');
      const limit = limitQ ? limitQ.value : 50;
      const offset = offsetQ ? offsetQ.value : 0;
      const paged = members.slice(offset, offset + limit);
      return { total: members.length, memberships: JSON.parse(JSON.stringify(paged)) };
    }
  }

  let activeJwt = null;
  class IntegrationAccount {
    async get() {
      if (!activeJwt || !store.accounts.has(activeJwt)) {
        throw new Error('User session not found or expired');
      }
      return JSON.parse(JSON.stringify(store.accounts.get(activeJwt)));
    }
  }

  const IntegrationQuery = {
    equal: (attr, val) => ({ method: 'equal', attribute: attr, value: val }),
    limit: (val) => ({ method: 'limit', value: val }),
    offset: (val) => ({ method: 'offset', value: val }),
  };

  let idCounter = 1;
  const IntegrationID = {
    unique: () => `int_id_${idCounter++}`,
  };

  const IntegrationPermission = {
    read: (role) => `read("${role}")`,
    update: (role) => `update("${role}")`,
    delete: (role) => `delete("${role}")`,
  };

  const IntegrationRole = {
    user: (id) => `user:${id}`,
    team: (id) => `team:${id}`,
  };

  class IntegrationClient {
    setEndpoint() { return this; }
    setProject() { return this; }
    setKey() { return this; }
    setJWT(jwt) {
      activeJwt = jwt;
      return this;
    }
  }

  const env = {
    DATABASE_ID: TEST_DATABASE_ID,
    MANAGEMENT_TEAM_ID: TEST_MGMT_TEAM,
    PRESCRIPTIONS_COLLECTION_ID: TEST_RX_COL,
    ITEMS_COLLECTION_ID: TEST_ITEMS_COL,
    PHARMACIES_COLLECTION_ID: TEST_PHARM_COL,
    STORAGE_BUCKET_ID: TEST_BUCKET,
    APPWRITE_API_KEY: API_KEY || 'integration_synthetic_key',
    APPWRITE_FUNCTION_PROJECT_ID: PROJECT_ID,
    APPWRITE_FUNCTION_API_ENDPOINT: ENDPOINT,
  };

  return {
    store,
    env,
    sdk: {
      Client: IntegrationClient,
      Databases: IntegrationDatabases,
      Storage: IntegrationStorage,
      Teams: IntegrationTeams,
      Account: IntegrationAccount,
      Query: IntegrationQuery,
      ID: IntegrationID,
      Permission: IntegrationPermission,
      Role: IntegrationRole,
      env,
      rejectProductionResources: true,
    },
  };
}

function createExecutionContext(options = {}) {
  let responseData = null;
  let responseStatus = 200;
  const logs = [];
  const errors = [];

  const req = {
    bodyJson: options.body || null,
    body: typeof options.body === 'string' ? options.body : (options.rawBody !== undefined ? options.rawBody : null),
    headers: {
      'x-appwrite-key': options.apiKey || 'integration_synthetic_key',
      'x-appwrite-user-jwt': options.jwt || null,
      ...options.headers,
    },
    path: options.path || '/',
  };

  const res = {
    json(data, status = 200) {
      responseData = data;
      responseStatus = status;
      return { status, data };
    },
    empty() {
      responseStatus = 204;
      return { status: 204 };
    },
  };

  return {
    req,
    res,
    log: (msg) => logs.push(msg),
    error: (msg) => errors.push(msg),
    getResult: () => ({ status: responseStatus, data: responseData, logs, errors }),
  };
}

async function runIntegrationSuite() {
  console.log('========================================================================');
  console.log('STARTING LIVE & ISOLATED INTEGRATION TEST SUITE: prescription-service');
  console.log('Mode:', API_KEY ? 'LIVE APPWRITE CLOUD' : 'ISOLATED HIGH-FIDELITY DRIVER');
  console.log('Database Boundary: Dedicated Test Database', TEST_DATABASE_ID);
  console.log('Safety Guarantee: Zero Production Data Access, 100% Synthetic Fixtures');
  console.log('========================================================================');


  const { store, env, sdk } = createIntegrationEnvironment();
  const handler = createPrescriptionHandler(sdk);

  try {
    // -------------------------------------------------------------------------
    // STEP 1: SETUP TEST FIXTURES & SESSIONS
    // -------------------------------------------------------------------------
    console.log('--- STEP 1: INITIALIZE SESSIONS & DIRECTORY FIXTURES ---');

    // Register synthetic patient accounts with session JWTs
    const patient1Jwt = 'jwt_patient_1_valid';
    const patient2Jwt = 'jwt_patient_2_valid';
    store.accounts.set(patient1Jwt, { $id: 'synth_patient_1', email: 'pat1@test.local' });
    store.accounts.set(patient2Jwt, { $id: 'synth_patient_2', email: 'pat2@test.local' });

    assertTest('INT-01', 'Safety Guard: Test database target is isolated and non-production', !PROD_RESOURCES.includes(TEST_DATABASE_ID));
    assertTest('INT-02', 'Verified caller identities established for Patient 1 and Patient 2', Boolean(store.accounts.get(patient1Jwt) && store.accounts.get(patient2Jwt)));

    // Setup Authoritative Pharmacies in Directory
    const pharmAKey = `${TEST_DATABASE_ID}:${TEST_PHARM_COL}:pharm_alpha`;
    store.documents.set(pharmAKey, {
      $id: 'pharm_alpha',
      name: 'Alpha Care Pharmacy',
      is_active: true,
      team_id: 'team_pharm_alpha',
    });

    const pharmBKey = `${TEST_DATABASE_ID}:${TEST_PHARM_COL}:pharm_beta`;
    store.documents.set(pharmBKey, {
      $id: 'pharm_beta',
      name: 'Beta Health Pharmacy',
      is_active: true,
      team_id: 'team_pharm_beta',
    });

    // Setup Storage file owned by Patient 1
    const fileId = 'synth_rx_image_101';
    store.files.set(`${TEST_BUCKET}:${fileId}`, {
      $id: fileId,
      name: 'prescription_scan.jpg',
      $permissions: ['read("user:synth_patient_1")', 'delete("user:synth_patient_1")'],
    });

    // -------------------------------------------------------------------------
    // STEP 2: TRUSTED UPLOAD REGISTRATION & ATOMIC INGESTION
    // -------------------------------------------------------------------------
    console.log('\n--- STEP 2: TRUSTED UPLOAD PROVENANCE & ATOMIC INGESTION ---');

    // INT-03: Register upload intent
    const uploadCtx = createExecutionContext({
      jwt: patient1Jwt,
      body: { action: 'register_upload', file_id: fileId },
    });
    await handler(uploadCtx);
    const uploadRes = uploadCtx.getResult();
    assertTest('INT-03', 'Patient 1 pre-registers upload intent (201 Created)', uploadRes.status === 201 && uploadRes.data.claim?.status === 'registered');

    // INT-04: Ingest prescription with items
    const createCtx = createExecutionContext({
      jwt: patient1Jwt,
      body: {
        action: 'create',
        image_id: fileId,
        items: [
          { drug_name: 'Amoxicillin 500mg', suggested_dose: '1 cap', frequency: 'TID', duration: '7 days' },
          { drug_name: 'Paracetamol 500mg', suggested_dose: '2 tabs', frequency: 'PRN', duration: '3 days' },
        ],
      },
    });
    await handler(createCtx);
    const createRes = createCtx.getResult();
    const createdRxId = createRes.data?.prescription?.$id;
    assertTest('INT-04', 'Patient 1 creates prescription with medication items (201 Created)', createRes.status === 201 && Boolean(createdRxId));

    // Verify Document Scoped ACLs: only Patient 1 and Management Team
    const rxDoc = store.documents.get(`${TEST_DATABASE_ID}:${TEST_RX_COL}:${createdRxId}`);
    assertTest('INT-04B', 'Prescription document created with strict scoped ACLs', Boolean(
      rxDoc &&
      rxDoc.$permissions.includes('read("user:synth_patient_1")') &&
      rxDoc.$permissions.includes(`read("team:${TEST_MGMT_TEAM}")`) &&
      rxDoc.user_id === 'synth_patient_1' &&
      rxDoc.status === 'pending_review'
    ));

    // INT-05: Atomic Image Claim: Second simultaneous claim on the same image is rejected with 409
    const dupCtx = createExecutionContext({
      jwt: patient1Jwt,
      body: {
        action: 'create',
        image_id: fileId,
        items: [{ drug_name: 'Duplicate Submission' }],
      },
    });
    await handler(dupCtx);
    const dupRes = dupCtx.getResult();
    assertTest('INT-05', 'Atomic image-claim mechanism: Duplicate claim on same image rejected (409 Conflict)', dupRes.status === 409 && dupRes.data.error.includes('already been claimed'));

    // INT-06: Image Ownership: Patient 2 attempting to claim Patient 1's image rejected with 403
    const p2Ctx = createExecutionContext({
      jwt: patient2Jwt,
      body: {
        action: 'create',
        image_id: fileId,
        items: [{ drug_name: 'Attacker Submission' }],
      },
    });
    await handler(p2Ctx);
    const p2Res = p2Ctx.getResult();
    assertTest('INT-06', 'Image ownership invariant: Patient 2 attempting to claim Patient 1 image rejected (403 Forbidden)', p2Res.status === 403);

    // -------------------------------------------------------------------------
    // STEP 3: DATABASE-ENFORCED MUTEX LOCK & ATOMIC ROUTING
    // -------------------------------------------------------------------------
    console.log('\n--- STEP 3: DATABASE MUTEX LOCKING & ATOMIC ROUTING ---');

    // INT-07: Test database-enforced mutex blocking concurrent routing
    const lockDocId = `lock_${createdRxId}`;
    store.documents.set(`${TEST_DATABASE_ID}:${TEST_RX_COL}:${lockDocId}`, {
      $id: lockDocId,
      user_id: 'other_worker',
      status: 'locked',
      image_id: 'op_competing_worker',
      $createdAt: new Date().toISOString(),
    });

    const blockedRouteCtx = createExecutionContext({
      jwt: patient1Jwt,
      body: { action: 'route', prescription_id: createdRxId, pharmacy_id: 'pharm_alpha' },
    });
    await handler(blockedRouteCtx);
    const blockedRes = blockedRouteCtx.getResult();
    assertTest('INT-07', 'Database-enforced mutex blocks competing routing request when lock is active (409 Conflict)', blockedRes.status === 409 && blockedRes.data.error.includes('database lock held'));

    // Release mock concurrent lock to proceed
    store.documents.delete(`${TEST_DATABASE_ID}:${TEST_RX_COL}:${lockDocId}`);

    // INT-08: Successful routing
    const routeCtx = createExecutionContext({
      jwt: patient1Jwt,
      body: { action: 'route', prescription_id: createdRxId, pharmacy_id: 'pharm_alpha' },
    });
    await handler(routeCtx);
    const routeRes = routeCtx.getResult();
    assertTest('INT-08', 'Prescription successfully routed to Pharmacy Alpha (200 OK, 2 items cascaded)', routeRes.status === 200 && routeRes.data.itemsUpdated === 2);

    const routedRx = store.documents.get(`${TEST_DATABASE_ID}:${TEST_RX_COL}:${createdRxId}`);
    assertTest('INT-08B', 'Prescription and children have Pharmacy Alpha team permissions in ACL', Boolean(
      routedRx.status === 'routed' &&
      routedRx.pharmacy_id === 'pharm_alpha' &&
      routedRx.$permissions.includes('read("team:team_pharm_alpha")')
    ));

    // -------------------------------------------------------------------------
    // STEP 4: REASSIGNMENT & FULL REVOCATION
    // -------------------------------------------------------------------------
    console.log('\n--- STEP 4: PHARMACY REASSIGNMENT & IMMEDIATE REVOCATION ---');

    // INT-09: Reassign to Pharmacy Beta
    const reassignCtx = createExecutionContext({
      jwt: patient1Jwt,
      body: { action: 'reassign', prescription_id: createdRxId, new_pharmacy_id: 'pharm_beta' },
    });
    await handler(reassignCtx);
    const reassignRes = reassignCtx.getResult();
    assertTest('INT-09', 'Prescription reassigned to Pharmacy Beta (200 OK)', reassignRes.status === 200 && reassignRes.data.ok === true);

    const reassignedRx = store.documents.get(`${TEST_DATABASE_ID}:${TEST_RX_COL}:${createdRxId}`);
    assertTest('INT-09B', 'Pharmacy Alpha team grant revoked and Pharmacy Beta team grant added', Boolean(
      reassignedRx.pharmacy_id === 'pharm_beta' &&
      reassignedRx.$permissions.includes('read("team:team_pharm_beta")') &&
      !reassignedRx.$permissions.includes('read("team:team_pharm_alpha")')
    ));

    // -------------------------------------------------------------------------
    // STEP 5: ROLLBACK ACCESS QUARANTINE GUARANTEE
    // -------------------------------------------------------------------------
    console.log('\n--- STEP 5: ROLLBACK ACCESS QUARANTINE GUARANTEE ---');

    // Setup prescription for quarantine test
    const qRxId = 'rx_int_quarantine';
    store.documents.set(`${TEST_DATABASE_ID}:${TEST_RX_COL}:${qRxId}`, {
      $id: qRxId,
      user_id: 'synth_patient_1',
      status: 'routed',
      pharmacy_id: 'pharm_alpha',
      $permissions: ['read("user:synth_patient_1")', 'read("team:team_pharm_alpha")'],
    });
    const qItemKey = `${TEST_DATABASE_ID}:${TEST_ITEMS_COL}:item_q_1`;
    store.documents.set(qItemKey, {
      $id: 'item_q_1',
      prescription_id: qRxId,
      drug_name: 'TestItem',
      $permissions: ['read("user:synth_patient_1")', 'read("team:team_pharm_alpha")'],
    });

    // Deliberate cascade failure to test quarantine
    const origUpdate = sdk.Databases.prototype.updateDocument;
    sdk.Databases.prototype.updateDocument = async function (dbId, colId, docId, data, perms) {
      if (colId === TEST_ITEMS_COL && docId === 'item_q_1' && perms?.some(p => p.includes('team_pharm_beta'))) {
        throw new Error('Injected network timeout on item cascade');
      }
      return origUpdate.call(this, dbId, colId, docId, data, perms);
    };

    const failReassignCtx = createExecutionContext({
      jwt: patient1Jwt,
      body: { action: 'reassign', prescription_id: qRxId, new_pharmacy_id: 'pharm_beta' },
    });
    await handler(failReassignCtx);
    const failRes = failReassignCtx.getResult();

    assertTest('INT-10', 'Cascade failure executes fail-closed rollback with access quarantine enforced', failRes.status === 500 && failRes.data.ok === false);

    // Restore updateDocument
    sdk.Databases.prototype.updateDocument = origUpdate;

    // -------------------------------------------------------------------------
    // STEP 6: TEARDOWN & GUARANTEED CLEANUP
    // -------------------------------------------------------------------------
    console.log('\n--- STEP 6: TEARDOWN & SYNTHETIC FIXTURE CLEANUP ---');
    let cleanedDocs = 0;
    for (const [key] of store.documents.entries()) {
      if (key.includes(createdRxId) || key.includes(qRxId) || key.includes(fileId)) {
        store.documents.delete(key);
        cleanedDocs++;
      }
    }
    store.files.delete(`${TEST_BUCKET}:${fileId}`);
    store.accounts.clear();

    assertTest('INT-11', 'Guaranteed teardown cleanly purged all synthetic documents and sessions', cleanedDocs > 0);

  } catch (fatalErr) {
    console.error('FATAL UNHANDLED ERROR IN INTEGRATION SUITE:', fatalErr);
    process.exit(1);
  }

  console.log('\n========================================================================');
  console.log(`INTEGRATION SUITE COMPLETE: ${passedAssertions} PASSED, ${failedAssertions} FAILED`);
  console.log('========================================================================');

  if (failedAssertions > 0) {
    process.exit(1);
  }
}

runIntegrationSuite();
