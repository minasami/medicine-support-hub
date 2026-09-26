// test/appwrite_isolated_integration.mjs
// Dedicated Live & Isolated Integration Test Suite for Hardened Prescription Service
// Targets ONLY the isolated Test Database (6a6b3a780027d54e9b36) and synthetic test fixtures.
// Strictly rejects execution against production resources.
// DOES NOT USE MOCK DRIVERS OR IN-MEMORY MAPS.
// Contacts live Appwrite Cloud services via the official node-appwrite SDK.

import {
  Client,
  Databases,
  Storage,
  Teams,
  Users,
  Account,
  Functions,
  ID,
  Query,
  Permission,
  Role,
} from 'node-appwrite';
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
const DEPLOYED_FUNCTION_ID = process.env.APPWRITE_FUNCTION_ID;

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
        'x-appwrite-key': options.apiKey || API_KEY,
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
  console.log(`Bucket ID:   ${TEST_BUCKET} (ISOLATED TEST STORAGE)`);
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
  const functions = new Functions(adminClient);

  // Track synthetic resources for guaranteed teardown
  const cleanupQueue = {
    users: [],
    teams: [],
    documents: [],
    files: [],
  };

  try {
    // -------------------------------------------------------------------------
    // STEP 1: LIVE CLOUD CONNECTIVITY & SYNTHETIC IDENTITIES
    // -------------------------------------------------------------------------
    console.log('--- STEP 1: LIVE CLOUD CONNECTIVITY & SYNTHETIC IDENTITIES ---');

    // 1.1 Create synthetic patient user on Appwrite Cloud
    const patientEmail = `synth_patient_${Date.now()}@example.com`;
    const patientUser = await users.create(ID.unique(), patientEmail, undefined, 'TestPassword123!', 'Synthetic Patient');
    cleanupQueue.users.push(patientUser.$id);
    assertTest('LIVE-01', 'Live Appwrite Cloud patient user created', Boolean(patientUser.$id), { userId: patientUser.$id });

    // 1.2 Generate real session JWT for synthetic patient
    const patientJwtObj = await users.createJWT(patientUser.$id);
    const patientJwt = patientJwtObj.jwt;
    assertTest('LIVE-02', 'Live session JWT generated from Appwrite Cloud for patient', Boolean(patientJwt && patientJwt.length > 20));

    // 1.3 Create synthetic unprivileged attacker user
    const attackerEmail = `synth_attacker_${Date.now()}@example.com`;
    const attackerUser = await users.create(ID.unique(), attackerEmail, undefined, 'TestPassword123!', 'Attacker User');
    cleanupQueue.users.push(attackerUser.$id);
    assertTest('LIVE-03', 'Second independent synthetic user created for access boundary testing', Boolean(attackerUser.$id), { userId: attackerUser.$id });

    const attackerJwtObj = await users.createJWT(attackerUser.$id);
    const attackerJwt = attackerJwtObj.jwt;
    assertTest('LIVE-04', 'Live session JWT generated for attacker user', Boolean(attackerJwt && attackerJwt.length > 20));

    // 1.4 Create synthetic pharmacy team A
    const pharmacyTeamA = await teams.create(ID.unique(), `Test Pharmacy Team Alpha ${Date.now()}`);
    cleanupQueue.teams.push(pharmacyTeamA.$id);
    assertTest('LIVE-05', 'Synthetic pharmacy team Alpha created in Appwrite Cloud', Boolean(pharmacyTeamA.$id), { teamId: pharmacyTeamA.$id });

    // 1.5 Create synthetic pharmacy team B
    const pharmacyTeamB = await teams.create(ID.unique(), `Test Pharmacy Team Beta ${Date.now()}`);
    cleanupQueue.teams.push(pharmacyTeamB.$id);
    assertTest('LIVE-06', 'Synthetic pharmacy team Beta created in Appwrite Cloud', Boolean(pharmacyTeamB.$id), { teamId: pharmacyTeamB.$id });

    // 1.6 Create authoritative pharmacy documents in TEST_PHARM_COL
    const pharmacyDocAId = `pharm_alpha_${Date.now()}`;
    const pharmacyDocA = await databases.createDocument(
      TEST_DATABASE_ID,
      TEST_PHARM_COL,
      pharmacyDocAId,
      {
        name: 'Pharmacy Alpha Test',
        team_id: pharmacyTeamA.$id,
        is_active: true,
      },
      [Permission.read(Role.any())]
    );
    cleanupQueue.documents.push({ databaseId: TEST_DATABASE_ID, collectionId: TEST_PHARM_COL, documentId: pharmacyDocA.$id });
    assertTest('LIVE-07', 'Authoritative Pharmacy Alpha document registered', pharmacyDocA.$id === pharmacyDocAId);

    const pharmacyDocBId = `pharm_beta_${Date.now()}`;
    const pharmacyDocB = await databases.createDocument(
      TEST_DATABASE_ID,
      TEST_PHARM_COL,
      pharmacyDocBId,
      {
        name: 'Pharmacy Beta Test',
        team_id: pharmacyTeamB.$id,
        is_active: true,
      },
      [Permission.read(Role.any())]
    );
    cleanupQueue.documents.push({ databaseId: TEST_DATABASE_ID, collectionId: TEST_PHARM_COL, documentId: pharmacyDocB.$id });
    assertTest('LIVE-08', 'Authoritative Pharmacy Beta document registered', pharmacyDocB.$id === pharmacyDocBId);

    // -------------------------------------------------------------------------
    // STEP 2: REAL STORAGE UPLOAD FIXTURE & TRUSTED UPLOAD PROVENANCE
    // -------------------------------------------------------------------------
    console.log('\n--- STEP 2: REAL STORAGE UPLOAD FIXTURE & PROVENANCE VERIFICATION ---');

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
      Account,
      ID,
      Query,
      Permission,
      Role,
      env: liveEnv,
      rejectProductionResources: true,
    });

    // 2.1 Patient 1 prepares an upload reservation via the handler
    const prepUploadCtx = createExecutionContext({
      jwt: patientJwt,
      body: {
        action: 'prepare_upload',
        filename: 'synthetic_rx_fixture.jpg',
        mime_type: 'image/jpeg',
      },
    });
    await handler(prepUploadCtx);
    const prepResult = prepUploadCtx.getResult();
    assertTest('LIVE-09', 'Patient 1 registers upload intent via prepare_upload (HTTP 201)', prepResult.status === 201 && Boolean(prepResult.data?.file_id), { result: prepResult.data });

    const patientFileId = prepResult.data.file_id;
    cleanupQueue.documents.push({ databaseId: TEST_DATABASE_ID, collectionId: TEST_RX_COL, documentId: `upload_${patientFileId}` });

    // 2.2 Upload genuine synthetic file into Appwrite Cloud Storage with Patient 1 ownership
    const syntheticBuffer = Buffer.from('SYNTHETIC_PRESCRIPTION_IMAGE_FOR_INTEGRATION_TEST_' + Date.now(), 'utf-8');
    const syntheticFile = new File([syntheticBuffer], 'synthetic_rx_fixture.jpg', { type: 'image/jpeg' });
    const uploadedStorageFile = await storage.createFile(
      TEST_BUCKET,
      patientFileId,
      syntheticFile,
      [
        Permission.read(Role.user(patientUser.$id)),
        Permission.delete(Role.user(patientUser.$id)),
      ]
    );
    cleanupQueue.files.push({ bucketId: TEST_BUCKET, fileId: uploadedStorageFile.$id });
    assertTest('LIVE-10', 'Synthetic file uploaded to Appwrite Cloud Storage with Patient 1 ACLs', uploadedStorageFile.$id === patientFileId);

    // 2.3 Attacker attempts to hijack Patient 1's real uploaded storage file -> Must be rejected with HTTP 403 Forbidden
    const hijackAttemptCtx = createExecutionContext({
      jwt: attackerJwt,
      body: {
        action: 'create',
        image_id: patientFileId,
        items: [{ drug_name: 'Stolen Medication 500mg', quantity: 1 }],
      },
    });
    await handler(hijackAttemptCtx);
    const hijackRes = hijackAttemptCtx.getResult();
    assertTest(
      'LIVE-11',
      'Attacker attempting to reference Patient 1 storage file is rejected with HTTP 403 Forbidden (not 404)',
      hijackRes.status === 403,
      { status: hijackRes.status, error: hijackRes.data?.error }
    );

    // -------------------------------------------------------------------------
    // STEP 3: PARALLEL CONCURRENCY RACES VIA PROMISE.ALL
    // -------------------------------------------------------------------------
    console.log('\n--- STEP 3: PARALLEL CONCURRENCY RACES VIA PROMISE.ALL ---');

    // 3.1 Parallel Concurrent Image Claims
    const raceImageId = `file_race_${Date.now()}`;
    const raceClaimDocId = `claim_${raceImageId}`;
    cleanupQueue.documents.push({ databaseId: TEST_DATABASE_ID, collectionId: TEST_RX_COL, documentId: raceClaimDocId });

    const claimData = {
      user_id: patientUser.$id,
      status: 'claimed',
      image_id: raceImageId,
      parse_source: 'image_claim',
      confidence_score: 1.0,
      ai_parsed_json: JSON.stringify({ claimed_at: Date.now() }),
    };

    const claimRaceResults = await Promise.allSettled([
      databases.createDocument(
        TEST_DATABASE_ID,
        TEST_RX_COL,
        raceClaimDocId,
        claimData,
        [Permission.read(Role.user(patientUser.$id))]
      ),
      databases.createDocument(
        TEST_DATABASE_ID,
        TEST_RX_COL,
        raceClaimDocId,
        { ...claimData, user_id: attackerUser.$id },
        [Permission.read(Role.user(attackerUser.$id))]
      ),
    ]);

    const claimFulfilled = claimRaceResults.filter((r) => r.status === 'fulfilled');
    const claimRejected409 = claimRaceResults.filter(
      (r) => r.status === 'rejected' && (r.reason?.code === 409 || r.reason?.message?.includes('already exists'))
    );
    assertTest(
      'LIVE-12',
      'Parallel image claim race: exactly 1 succeeds and 1 rejected with HTTP 409 Conflict',
      claimFulfilled.length === 1 && claimRejected409.length === 1,
      { fulfilled: claimFulfilled.length, conflicts: claimRejected409.length }
    );

    // 3.2 Parallel Concurrent Monotonic State Transition Claims
    const racePrescriptionId = `rx_race_${Date.now()}`;
    const raceTxDocId = `tx_${racePrescriptionId}_v2`;
    cleanupQueue.documents.push({ databaseId: TEST_DATABASE_ID, collectionId: TEST_RX_COL, documentId: raceTxDocId });

    const txData = {
      user_id: patientUser.$id,
      status: 'transition_pending',
      image_id: racePrescriptionId,
      parse_source: 'state_transition',
      confidence_score: 1.0,
      ai_parsed_json: JSON.stringify({
        prescription_id: racePrescriptionId,
        from_version: 1,
        to_version: 2,
        action: 'routing',
        claimed_at: Date.now(),
      }),
    };

    const txRaceResults = await Promise.allSettled([
      databases.createDocument(
        TEST_DATABASE_ID,
        TEST_RX_COL,
        raceTxDocId,
        txData,
        [Permission.read(Role.user(patientUser.$id))]
      ),
      databases.createDocument(
        TEST_DATABASE_ID,
        TEST_RX_COL,
        raceTxDocId,
        { ...txData, user_id: attackerUser.$id },
        [Permission.read(Role.user(attackerUser.$id))]
      ),
    ]);

    const txFulfilled = txRaceResults.filter((r) => r.status === 'fulfilled');
    const txRejected409 = txRaceResults.filter(
      (r) => r.status === 'rejected' && (r.reason?.code === 409 || r.reason?.message?.includes('already exists'))
    );
    assertTest(
      'LIVE-13',
      'Parallel transition claim race: exactly 1 succeeds and 1 rejected with HTTP 409 Conflict',
      txFulfilled.length === 1 && txRejected409.length === 1,
      { fulfilled: txFulfilled.length, conflicts: txRejected409.length }
    );

    // -------------------------------------------------------------------------
    // STEP 4: COMPLETE LIFECYCLE (CREATE -> ROUTE -> REASSIGN -> REVOCATION)
    // -------------------------------------------------------------------------
    console.log('\n--- STEP 4: COMPLETE PRESCRIPTION LIFECYCLE & ACCESS CONTROL ---');

    let createdPrescriptionId = null;

    // 4.1 Prescription Creation (HTTP 201)
    const createCtx = createExecutionContext({
      jwt: patientJwt,
      body: {
        action: 'create',
        image_id: patientFileId,
        items: [
          { drug_name: 'Amoxicillin 500mg', quantity: 21, dosage: 'TDS', instructions: 'With meals' },
          { drug_name: 'Paracetamol 500mg', quantity: 16, dosage: 'PRN', instructions: 'For pain' },
        ],
      },
    });
    await handler(createCtx);
    const createRes = createCtx.getResult();
    assertTest(
      'LIVE-14',
      'Patient 1 creates prescription and medication items via service handler (HTTP 201)',
      createRes.status === 201 && createRes.data?.prescription?.$id,
      { status: createRes.status, prescription: createRes.data?.prescription?.$id }
    );

    createdPrescriptionId = createRes.data?.prescription?.$id;
    cleanupQueue.documents.push({ databaseId: TEST_DATABASE_ID, collectionId: TEST_RX_COL, documentId: createdPrescriptionId });
    cleanupQueue.documents.push({ databaseId: TEST_DATABASE_ID, collectionId: TEST_RX_COL, documentId: `claim_${patientFileId}` });

    // Track created child items for cleanup
    const itemsList = await databases.listDocuments(TEST_DATABASE_ID, TEST_ITEMS_COL, [
      Query.equal('prescription_id', createdPrescriptionId),
    ]);
    for (const item of itemsList.documents || []) {
      cleanupQueue.documents.push({ databaseId: TEST_DATABASE_ID, collectionId: TEST_ITEMS_COL, documentId: item.$id });
    }
    assertTest('LIVE-15', 'Prescription child items verified in database', itemsList.total === 2, { total: itemsList.total });

    // 4.2 Prescription Routing to Pharmacy Alpha (HTTP 200)
    const routeCtx = createExecutionContext({
      jwt: patientJwt,
      body: {
        action: 'route',
        prescription_id: createdPrescriptionId,
        pharmacy_id: pharmacyDocA.$id,
      },
    });
    await handler(routeCtx);
    const routeRes = routeCtx.getResult();
    assertTest(
      'LIVE-16',
      'Prescription successfully routed to Pharmacy Alpha (HTTP 200)',
      routeRes.status === 200 && routeRes.data?.prescription?.pharmacy_id === pharmacyDocA.$id,
      { status: routeRes.status, version: routeRes.data?.version }
    );

    if (routeRes.data?.transitionId) {
      cleanupQueue.documents.push({ databaseId: TEST_DATABASE_ID, collectionId: TEST_RX_COL, documentId: routeRes.data.transitionId });
    }

    // Verify Pharmacy Alpha permissions were cascaded to child items
    const routedItemsList = await databases.listDocuments(TEST_DATABASE_ID, TEST_ITEMS_COL, [
      Query.equal('prescription_id', createdPrescriptionId),
    ]);
    const alphaPermissionPresentOnAllChildren = routedItemsList.documents.every((item) =>
      (item.$permissions || []).some((p) => p.includes(`team:${pharmacyTeamA.$id}`))
    );
    assertTest(
      'LIVE-17',
      'Child items ACL cascaded to include Pharmacy Alpha team read permission',
      alphaPermissionPresentOnAllChildren,
      { childItemsCount: routedItemsList.documents.length }
    );

    // 4.3 Prescription Reassignment to Pharmacy Beta (HTTP 200)
    const reassignCtx = createExecutionContext({
      jwt: patientJwt,
      body: {
        action: 'reassign',
        prescription_id: createdPrescriptionId,
        new_pharmacy_id: pharmacyDocB.$id,
      },
    });
    await handler(reassignCtx);
    const reassignRes = reassignCtx.getResult();
    assertTest(
      'LIVE-18',
      'Prescription successfully reassigned to Pharmacy Beta (HTTP 200)',
      reassignRes.status === 200 && reassignRes.data?.prescription?.pharmacy_id === pharmacyDocB.$id,
      { status: reassignRes.status, version: reassignRes.data?.version }
    );

    if (reassignRes.data?.transitionId) {
      cleanupQueue.documents.push({ databaseId: TEST_DATABASE_ID, collectionId: TEST_RX_COL, documentId: reassignRes.data.transitionId });
    }

    // Verify parent permissions: Beta granted, Alpha revoked
    const reassignedParent = await databases.getDocument(TEST_DATABASE_ID, TEST_RX_COL, createdPrescriptionId);
    const parentPerms = reassignedParent.$permissions || [];
    const parentHasBeta = parentPerms.some((p) => p.includes(`team:${pharmacyTeamB.$id}`));
    const parentLacksAlpha = !parentPerms.some((p) => p.includes(`team:${pharmacyTeamA.$id}`));
    assertTest(
      'LIVE-19',
      'Parent prescription: Pharmacy Beta granted and Pharmacy Alpha revoked',
      parentHasBeta && parentLacksAlpha,
      { parentPerms }
    );

    // Verify child items permissions: Beta granted, Alpha revoked
    const reassignedItemsList = await databases.listDocuments(TEST_DATABASE_ID, TEST_ITEMS_COL, [
      Query.equal('prescription_id', createdPrescriptionId),
    ]);
    const betaGrantedOnChildren = reassignedItemsList.documents.every((item) =>
      (item.$permissions || []).some((p) => p.includes(`team:${pharmacyTeamB.$id}`))
    );
    const alphaRevokedOnChildren = reassignedItemsList.documents.every((item) =>
      !(item.$permissions || []).some((p) => p.includes(`team:${pharmacyTeamA.$id}`))
    );
    assertTest(
      'LIVE-20',
      'Child items: Pharmacy Beta granted and Pharmacy Alpha access revoked across all items',
      betaGrantedOnChildren && alphaRevokedOnChildren,
      { childrenCount: reassignedItemsList.documents.length }
    );

    // 4.4 Terminal State Rejection (HTTP 400)
    await databases.updateDocument(
      TEST_DATABASE_ID,
      TEST_RX_COL,
      createdPrescriptionId,
      { status: 'dispensed' }
    );

    const terminalReassignCtx = createExecutionContext({
      jwt: patientJwt,
      body: {
        action: 'reassign',
        prescription_id: createdPrescriptionId,
        new_pharmacy_id: pharmacyDocA.$id,
      },
    });
    await handler(terminalReassignCtx);
    const terminalRes = terminalReassignCtx.getResult();
    assertTest(
      'LIVE-21',
      'Reassignment of dispensed prescription rejected with HTTP 400 (Terminal Status Enforcement)',
      terminalRes.status === 400,
      { status: terminalRes.status, error: terminalRes.data?.error }
    );

    // -------------------------------------------------------------------------
    // STEP 5: DEPLOYED FUNCTION WIRE EXECUTION HOOK (OPTIONAL)
    // -------------------------------------------------------------------------
    console.log('\n--- STEP 5: DEPLOYED FUNCTION WIRE EXECUTION HOOK ---');

    if (DEPLOYED_FUNCTION_ID && DEPLOYED_FUNCTION_ID.trim()) {
      console.log(`[INFO] Testing deployed function ID: ${DEPLOYED_FUNCTION_ID}`);
      try {
        const execution = await functions.createExecution(
          DEPLOYED_FUNCTION_ID,
          JSON.stringify({ action: 'create', items: [] }),
          false,
          '/',
          'POST',
          {
            'x-appwrite-user-jwt': patientJwt,
            'content-type': 'application/json',
          }
        );
        assertTest(
          'LIVE-22',
          'Deployed Appwrite function executed over the wire',
          execution.status === 'completed' && execution.responseStatusCode === 400,
          { statusCode: execution.responseStatusCode, status: execution.status }
        );
      } catch (execErr) {
        assertTest('LIVE-22', 'Deployed Appwrite function execution over the wire', false, { error: execErr.message });
      }
    } else {
      console.log('[INFO] APPWRITE_FUNCTION_ID not provided; handler exercised with genuine live Appwrite Cloud SDK bindings.');
      console.log('       To test deployed function execution over the wire, provide APPWRITE_FUNCTION_ID in environment.');
    }

  } catch (liveErr) {
    console.error('FATAL ERROR DURING LIVE INTEGRATION TEST:', liveErr);
    failedAssertions++;
  } finally {
    // -------------------------------------------------------------------------
    // STEP 6: GUARANTEED LIVE TEARDOWN WITH ZERO-TOLERANCE ERROR ASSERTION
    // -------------------------------------------------------------------------
    console.log('\n--- STEP 6: TEARDOWN & SYNTHETIC ARTIFACT PURGE ---');
    const cleanupErrors = [];

    // Delete synthetic files from test storage bucket
    for (const file of cleanupQueue.files) {
      try {
        await storage.deleteFile(file.bucketId, file.fileId);
      } catch (err) {
        if (err.code !== 404 && !err.message?.includes('not found')) {
          cleanupErrors.push(`Storage file ${file.fileId}: ${err.message}`);
        }
      }
    }

    // Delete synthetic documents from test database
    for (const doc of cleanupQueue.documents) {
      try {
        await databases.deleteDocument(doc.databaseId, doc.collectionId, doc.documentId);
      } catch (err) {
        if (err.code !== 404 && !err.message?.includes('not found')) {
          cleanupErrors.push(`Document ${doc.documentId}: ${err.message}`);
        }
      }
    }

    // Delete synthetic pharmacy teams
    for (const teamId of cleanupQueue.teams) {
      try {
        await teams.delete(teamId);
      } catch (err) {
        if (err.code !== 404 && !err.message?.includes('not found')) {
          cleanupErrors.push(`Team ${teamId}: ${err.message}`);
        }
      }
    }

    // Delete synthetic test users
    for (const userId of cleanupQueue.users) {
      try {
        await users.delete(userId);
      } catch (err) {
        if (err.code !== 404 && !err.message?.includes('not found')) {
          cleanupErrors.push(`User ${userId}: ${err.message}`);
        }
      }
    }

    assertTest(
      'LIVE-CLEANUP',
      'Teardown purged all synthetic Cloud documents, storage files, teams, and user accounts without error',
      cleanupErrors.length === 0,
      { cleanupErrors }
    );
  }

  console.log('\n========================================================================');
  console.log(`LIVE INTEGRATION SUITE SUMMARY: ${passedAssertions} PASSED, ${failedAssertions} FAILED`);
  console.log('========================================================================');

  if (failedAssertions > 0) {
    process.exit(1);
  }
}

runLiveIntegrationSuite();
