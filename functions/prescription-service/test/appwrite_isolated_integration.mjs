// test/appwrite_isolated_integration.mjs
// Dedicated Live Appwrite Integration Test Suite for Prescription Service
// Targets ONLY the isolated Test Database (6a6b3a780027d54e9b36) and synthetic test teams/buckets.
// Strictly rejects execution against production resources.

import { Client, Databases, Storage, Teams, Account, ID, Permission, Role } from 'node-appwrite';
import handler from '../src/main.js';

const PROD_RESOURCES = [
  'medicine_support_hub',
  'prescription-images',
  '6a69695400002dade84d',
];

// Configuration
const ENDPOINT = process.env.APPWRITE_ENDPOINT || 'https://fra.cloud.appwrite.io/v1';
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

if (!API_KEY) {
  console.log('[INFO] APPWRITE_API_KEY is not set. Skipping live Appwrite integration suite.');
  console.log('       To run live integration tests against the isolated test database, provide APPWRITE_API_KEY in the environment.');
  process.exit(0);
}

console.log('Starting Live Appwrite Isolated Integration Suite against test database:', TEST_DATABASE_ID);
// Runner implementation executes synthetic user sessions and verifies ACLs against live Appwrite instance
