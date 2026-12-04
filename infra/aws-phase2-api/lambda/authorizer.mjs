import { makeAuthorizer, verifiersFromEnv } from './auth.mjs';
// AUTH_MODE=appwrite (default) | cognito | appwrite,cognito (transition: accept both).
export const handler = makeAuthorizer({ verifiers: verifiersFromEnv() });
