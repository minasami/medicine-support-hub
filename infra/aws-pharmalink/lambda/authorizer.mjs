import { makeAppwriteAuthorizer } from '../../aws-core/lambda/auth.mjs';

// Remote Appwrite /account validation boundary from shared core (PR #299).
export const makeAuthorizer = makeAppwriteAuthorizer;
export const handler = makeAuthorizer();
