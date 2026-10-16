// Lambda entry for the Pharmalink API (in the VPC, next to RDS). Trusts only the user id the authorizer put in
// requestContext.authorizer.lambda. PHARMALINK_ENABLED must be 'true' or every route answers 404 disabled.
import { makeHandler } from '../handler.mjs';
import { tx } from './db.mjs';
export const handler = makeHandler({ db: { tx } });
