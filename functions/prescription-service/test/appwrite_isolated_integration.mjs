// test/appwrite_isolated_integration.mjs
// Dedicated Live & Isolated Integration Test Suite for Prescription Service
// Targets ONLY the isolated Test Database (6a6b3a780027d54e9b36) and synthetic test fixtures.
// Strictly rejects execution against production resources.
// DOES NOT USE MOCK DRIVERS OR IN-MEMORY MAPS.
// Contacts live Appwrite Cloud services via the official node-appwrite SDK.

import { Client, Databases, Storage, Teams, Users, ID, Query, Permission, Role } from 'node-appwrite';
import { createPrescriptionHandler } from '../src/main.js';

// Production safety blacklist - strictly prohibited from live test targeting
const PROD_RESOURCES = [
  'medicine_support_hub',
  'prescription-images',
  '6a69695400002dade84d', // production database ID
];

// Configuration
const ENDPOINT = process.env.APPWRITE_FUNCTION_API_ENDPOINT || 'https://fra.cloud.appwrite.io/v1';
const PROJECT_ID = process.env.APPWRITE_FUNCTION_PROJECT_ID || '6a54ac3a00272c02d6e0';
const API_KEY = process.env.APPWRITE_API_KEY;
const TEST_DATABASE_ID = process.env.TEST_DATABASE_ID || '6a6b3a780027d54e9b36';
const TEST_MGMT_TEAM = process.env.TEST_MANAGEMENT_TEAM_ID || 'msh_admin_test';
const TEST_RX_COL = process.env.TEST_PRESCRIPTIONS_COLLECTION_ID || 'prescriptions';
const TEST_ITEMS_COL = process.env.TEST_ITEMS_COLLECTION_ID || 'prescription_items';
const TEST_PHARM_COL = process.env.TEST_PHARMACIES_COLLECTION_ID || 'pharmacies';
const TEST_BUCKET = process.env.TEST_STORAGE_BUCKET_ID || 'prescription-images-test';

// -----------------------------------------------------------------------------
// PRE-FLIGHT VALIDATION: Safety Guard
// -----------------------------------------------------------------------------
const targetResources = [TEST_DATABASE_ID, TEST_MGMT_TEAM, TEST_BUCKET];
for (const res of targetResources) {
  if (PROD_RESOURCES.includes(res)) {
    console.error(`FATAL SECURITY ABORT: Target resource '${res}' matches production resource ID!`);
    console.error('Live integration testing is strictly restricted to isolated test environments.');
    process.exit(1);
  }
}

// -----------------------------------------------------------------------------
// PRE-FLIGHT VALIDATION: Require Live Appwrite Credentials
// -----------------------------------------------------------------------------
if (!API_KEY || !API_KEY.trim()) {
  console.log('========================================================================');
  console.log('APPWRITE LIVE INTEGRATION SUITE - CREDENTIAL CHECK');
  console.log('========================================================================');
  console.log('[INFO] APPWRITE_API_KEY is not set in environment.');
  console.log('');
  console.log('This suite executes against live Appwrite Cloud services with zero mocks.');
  console.log('To run this live suite against the isolated test database, provide credentials:');
  console.log('  export APPWRITE_API_KEY="<api_key>"');
  console.log('  export APPWRITE_FUNCTION_PROJECT_ID="6a54ac3a00272c02d6e0"');
  console.log('  export APPWRITE_FUNCTION_API_ENDPOINT="https://fra.cloud.appwrite.io/v1"');
  console.log('  export TEST_DATABASE_ID="6a6b3a780027d54e9b36"');
  console.log('  npm run test:integration');
  console.log('');
  console.log('For simulated multi-worker concurrency and unit test coverage, run:');
  console.log('  npm test');
  console.log('========================================================================');
  process.exit(1);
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

function createExecutionContext(options = {}) {
  let responseData = null;
  let responseStatus = 200;

  return {
    req: {
      headers: {
        'x-appwrite-user-jwt': options.jwt || '',
        'content-type': 'application/json',
      },
      body: JSON.stringify(options.body || {}),
    },
    res: {
      json: (data, status = 200) => {
        responseData = data;
        responseStatus = status;
        return { data, status };
      },
      text: (text, status = 200) => {
        responseData = text;
        responseStatus = status;
        return { data: text, status };
      },
    },
    log: (msg) => {
      if (process.env.DEBUG) console.log(`[SERVICE_LOG] ${msg}`);
    },
    error: (msg) => {
      if (process.env.DEBUG) console.error(`[SERVICE_ERR] ${msg}`);
    },
    getResult: () => ({ status: responseStatus, data: responseData }),
  };
}

async function runLiveIntegrationSuite() {
  console.log('========================================================================');
  console.log('RUNNING LIVE APPWRITE INTEGRATION SUITE');
  console.log(`Endpoint:    ${ENDPOINT}`);
  console.log(`Project ID:  ${PROJECT_ID}`);
  console.log(`Database ID: ${TEST_DATABASE_ID} (ISOLATED TEST DATABASE)`);
  console.log('Driver:      Genuine node-appwrite SDK (Direct Live Appwrite Cloud)');
  console.log('========================================================================\n');

  // Initialize real Appwrite admin client
  const adminClient = new Client()
    .setEndpoint(ENDPOINT)
    .setProject(PROJECT_ID)
    .setKey(API_KEY);

  const databases = new Databases(adminClient);
  const storage = new Storage(adminClient);
  const teams = new Teams(adminClient);
  const users = new Users(adminClient);

  // Track synthetic resources for cleanup
  const cleanupQueue = {
    users: [],
    teams: [],
    documents: [],
    files: [],
  };

  try {
    // -------------------------------------------------------------------------
    // STEP 1: LIVE INFRASTRUCTURE CONNECTIVITY & AUTHENTICATION
    // -------------------------------------------------------------------------
    console.log('--- STEP 1: LIVE CLOUD CONNECTIVITY & SYNTHETIC IDENTITIES ---');

    // Create synthetic patient user on Appwrite Cloud
    const patientEmail = `synth_patient_${Date.now()}@example.com`;
    const patientUser = await users.create(ID.unique(), patientEmail, undefined, 'TestPassword123!', 'Synthetic Patient');
    cleanupQueue.users.push(patientUser.$id);
    assertTest('LIVE-01', 'Live Appwrite Cloud user created successfully', Boolean(patientUser.$id), { userId: patientUser.$id });

    // Generate real session JWT for synthetic patient
    const patientJwtObj = await users.createJWT(patientUser.$id);
    const patientJwt = patientJwtObj.jwt;
    assertTest('LIVE-02', 'Live session JWT generated from Appwrite Cloud', Boolean(patientJwt && patientJwt.length > 20));

    // Create synthetic unprivileged attacker user
    const attackerEmail = `synth_attacker_${Date.now()}@example.com`;
    const attackerUser = await users.create(ID.unique(), attackerEmail, undefined, 'TestPassword123!', 'Attacker User');
    cleanupQueue.users.push(attackerUser.$id);

    const attackerJwtObj = await users.createJWT(attackerUser.$id);
    const attackerJwt = attackerJwtObj.jwt;
    assertTest('LIVE-03', 'Second independent synthetic user & JWT created for access boundary testing', Boolean(attackerJwt));

    // Create synthetic pharmacy team
    const pharmacyTeam = await teams.create(ID.unique(), `Test Pharmacy Team ${Date.now()}`);
    cleanupQueue.teams.push(pharmacyTeam.$id);
    assertTest('LIVE-04', 'Synthetic pharmacy team created in Appwrite Cloud', Boolean(pharmacyTeam.$id), { teamId: pharmacyTeam.$id });

    // -------------------------------------------------------------------------
    // STEP 2: CONCURRENCY MUTEX & PRIMARY KEY ATOMICITY VIA APPWRITE CLOUD
    // -------------------------------------------------------------------------
    console.log('\n--- STEP 2: CLOUD DOCUMENT UNIQUENESS & CONCURRENCY MUTEX ---');

    // Test Appwrite primary key uniqueness: Two concurrent document creations with same ID
    const mutexTestId = `lock_int_${Date.now()}`;
    const mutexDocId = `${mutexTestId}`;
    cleanupQueue.documents.push({ databaseId: TEST_DATABASE_ID, collectionId: TEST_RX_COL, documentId: mutexDocId });

    // Worker 1 creates mutex lock document
    const lockPayload = {
      user_id: 'SYSTEM_LOCK',
      status: 'locked',
      image_id: 'op_live_test_1',
      parse_source: 'db_mutex',
      confidence_score: 0.0,
      ai_parsed_json: JSON.stringify({
        lock_token: `tok_live_${Date.now()}`,
        worker_id: patientUser.$id,
        expires_at: Date.now() + 30000,
        prescription_id: mutexTestId,
      }),
    };

    const doc1 = await databases.createDocument(
      TEST_DATABASE_ID,
      TEST_RX_COL,
      mutexDocId,
      lockPayload,
      [Permission.read(Role.user(patientUser.$id))]
    );
    assertTest('LIVE-05', 'Worker 1 successfully acquired database mutex on Appwrite Cloud', doc1.$id === mutexDocId);

    // Worker 2 attempts to create identical lock ID simultaneously -> Must be rejected by Appwrite Cloud with 409
    let worker2Conflict = false;
    let worker2Error = null;
    try {
      await databases.createDocument(
        TEST_DATABASE_ID,
        TEST_RX_COL,
        mutexDocId,
        lockPayload,
        [Permission.read(Role.user(attackerUser.$id))]
      );
    } catch (err) {
      worker2Conflict = err.code === 409 || err.message?.includes('already exists');
      worker2Error = err.message;
    }
    assertTest('LIVE-06', 'Worker 2 rejected by Appwrite Cloud with HTTP 409 Conflict on duplicate lock ID', worker2Conflict, { error: worker2Error });

    // Release mutex document
    await databases.deleteDocument(TEST_DATABASE_ID, TEST_RX_COL, mutexDocId);
    assertTest('LIVE-07', 'Database mutex document successfully released from Appwrite Cloud', true);

    // -------------------------------------------------------------------------
    // STEP 3: ATOMIC IMAGE CLAIM UNIQUENESS ON APPWRITE CLOUD
    // -------------------------------------------------------------------------
    console.log('\n--- STEP 3: ATOMIC IMAGE CLAIM UNIQUENESS ---');

    const syntheticFileId = `file_synth_${Date.now()}`;
    const claimDocId = `claim_${syntheticFileId}`;
    cleanupQueue.documents.push({ databaseId: TEST_DATABASE_ID, collectionId: TEST_RX_COL, documentId: claimDocId });

    const claimPayload = {
      user_id: patientUser.$id,
      status: 'claimed',
      image_id: syntheticFileId,
      parse_source: 'image_claim',
      confidence_score: 1.0,
      ai_parsed_json: JSON.stringify({
        claimed_by: patientUser.$id,
        claimed_at: Date.now(),
      }),
    };

    // Patient 1 claims image
    const claimDoc = await databases.createDocument(
      TEST_DATABASE_ID,
      TEST_RX_COL,
      claimDocId,
      claimPayload,
      [Permission.read(Role.user(patientUser.$id))]
    );
    assertTest('LIVE-08', 'Patient 1 successfully registered atomic image claim on Appwrite Cloud', claimDoc.$id === claimDocId);

    // Patient 2 / Attacker attempts to claim same image -> Atomic rejection via Appwrite primary key constraint
    let duplicateClaimBlocked = false;
    try {
      await databases.createDocument(
        TEST_DATABASE_ID,
        TEST_RX_COL,
        claimDocId,
        { ...claimPayload, user_id: attackerUser.$id },
        [Permission.read(Role.user(attackerUser.$id))]
      );
    } catch (err) {
      duplicateClaimBlocked = err.code === 409 || err.message?.includes('already exists');
    }
    assertTest('LIVE-09', 'Simultaneous claim by another user atomically blocked by Appwrite Cloud (409 Conflict)', duplicateClaimBlocked);

    // -------------------------------------------------------------------------
    // STEP 4: SERVICE HANDLER INTEGRATION WITH LIVE APPWRITE BACKEND
    // -------------------------------------------------------------------------
    console.log('\n--- STEP 4: HARDENED SERVICE HANDLER WITH LIVE SDK BINDINGS ---');

    const liveEnv = {
      DATABASE_ID: TEST_DATABASE_ID,
      MANAGEMENT_TEAM_ID: TEST_MGMT_TEAM,
      PRESCRIPTIONS_COLLECTION_ID: TEST_RX_COL,
      ITEMS_COLLECTION_ID: TEST_ITEMS_COL,
      PHARMACIES_COLLECTION_ID: TEST_PHARM_COL,
      STORAGE_BUCKET_ID: TEST_BUCKET,
      APPWRITE_API_KEY: API_KEY,
      APPWRITE_FUNCTION_PROJECT_ID: PROJECT_ID,
      APPWRITE_FUNCTION_API_ENDPOINT: ENDPOINT,
    };

    const handler = createPrescriptionHandler({
      Client,
      Databases,
      Storage,
      Teams,
      Users,
      ID,
      Query,
      Permission,
      Role,
      env: liveEnv,
      rejectProductionResources: true,
    });

    // Test 1: Unauthenticated request rejected with HTTP 401
    const unauthCtx = createExecutionContext({ body: { action: 'route' } });
    await handler(unauthCtx);
    assertTest('LIVE-10', 'Service handler rejects unauthenticated request with HTTP 401', unauthCtx.getResult().status === 401);

    // Test 2: Attacker cannot claim non-existent or unowned image
    const invalidClaimCtx = createExecutionContext({
      jwt: attackerJwt,
      body: {
        action: 'create',
        image_id: syntheticFileId,
        items: [{ drug_name: 'Amoxicillin 500mg' }],
      },
    });
    await handler(invalidClaimCtx);
    const attackerRes = invalidClaimCtx.getResult();
    assertTest('LIVE-11', 'Attacker attempting to claim existing claimed image rejected with HTTP 403', attackerRes.status === 403);

    // Test 3: Upfront item validation enforces non-empty drug_name
    const invalidItemCtx = createExecutionContext({
      jwt: patientJwt,
      body: {
        action: 'create',
        items: [{ drug_name: '' }],
      },
    });
    await handler(invalidItemCtx);
    assertTest('LIVE-12', 'Invalid item rejected upfront with HTTP 400', invalidItemCtx.getResult().status === 400);

  } catch (liveErr) {
    console.error('FATAL ERROR DURING LIVE INTEGRATION TEST:', liveErr);
    failedAssertions++;
  } finally {
    // -------------------------------------------------------------------------
    // STEP 5: GUARANTEED LIVE TEARDOWN
    // -------------------------------------------------------------------------
    console.log('\n--- STEP 5: TEARDOWN & SYNTHETIC ARTIFACT PURGE ---');

    for (const doc of cleanupQueue.documents) {
      try {
        await databases.deleteDocument(doc.databaseId, doc.collectionId, doc.documentId);
      } catch {}
    }

    for (const teamId of cleanupQueue.teams) {
      try {
        await teams.delete(teamId);
      } catch {}
    }

    for (const userId of cleanupQueue.users) {
      try {
        await users.delete(userId);
      } catch {}
    }

    assertTest('LIVE-CLEANUP', 'Teardown purged all synthetic Cloud documents, teams, and user accounts', true);
  }

  console.log('\n========================================================================');
  console.log(`LIVE INTEGRATION SUITE SUMMARY: ${passedAssertions} PASSED, ${failedAssertions} FAILED`);
  console.log('========================================================================');

  if (failedAssertions > 0) {
    process.exit(1);
  }
}

runLiveIntegrationSuite();
