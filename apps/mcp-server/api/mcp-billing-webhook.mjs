import { handleBillingWebhook } from '../src/mcp-billing.mjs';
export const config = { api: { bodyParser: false } };
export default handleBillingWebhook;
