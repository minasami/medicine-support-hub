import { makeConfigHandler } from './config.mjs';
const { SSMClient, GetParameterCommand } = await import('@aws-sdk/client-ssm'); // provided by the Lambda runtime
const ssm = new SSMClient({});
const read = name => async () => (await ssm.send(new GetParameterCommand({ Name: name }))).Parameter?.Value;
const name = process.env.AUTH_MODE_PARAM;
const storageName = process.env.STORAGE_CONFIG_PARAM;
export const handler = makeConfigHandler({
  readValue: read(name),
  // Optional: until the storage parameter exists GetParameter throws and the last good value (initially unset) stands.
  readStorage: storageName ? read(storageName) : undefined,
  fallback: process.env.AUTH_MODE_FALLBACK || 'both',
});
