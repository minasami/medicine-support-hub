import fs from "node:fs";
import { loadEnvFile } from "node:process";

const envPath = new URL("../../.env", import.meta.url);
if (fs.existsSync(envPath)) loadEnvFile(envPath);

const env = process.env;
const endpoint = (env.APPWRITE_ENDPOINT || env.VITE_APPWRITE_ENDPOINT || "https://fra.cloud.appwrite.io/v1").replace(/\/$/, "");
const database = env.APPWRITE_DATABASE_ID || env.VITE_APPWRITE_DATABASE_ID || "medicine_support_hub";
const collection = env.APPWRITE_MEDICINES_COLLECTION_ID || env.VITE_APPWRITE_MEDICINES_COLLECTION_ID || "medicines";
export async function request(route, method = "GET", body) {
  if (!env.APPWRITE_API_KEY) throw new Error("APPWRITE_API_KEY required (environment or .env)");
  const response = await fetch(`${endpoint}/databases/${database}/collections/${collection}${route}`, {
    method,
    headers: {
      "X-Appwrite-Project": env.APPWRITE_PROJECT_ID || env.VITE_APPWRITE_PROJECT_ID || "6a54ac3a00272c02d6e0",
      "X-Appwrite-Key": env.APPWRITE_API_KEY,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) {
    const error = new Error(`Appwrite ${method} ${route}: HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}
