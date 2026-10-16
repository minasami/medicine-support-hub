// Reuse the shared validating authorizer; no module-specific identity or roles.
import { makeAppwriteAuthorizer } from '../../aws-core/lambda/auth.mjs';
export const handler = makeAppwriteAuthorizer();
