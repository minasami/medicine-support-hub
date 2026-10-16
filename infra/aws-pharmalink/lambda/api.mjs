import { pool } from './db.mjs';
import { makeHandler } from '../handler.mjs';
export const handler = makeHandler({ pool });
