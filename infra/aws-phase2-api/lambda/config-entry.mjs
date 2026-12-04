import { makeConfigHandler } from './config.mjs';
const { SSMClient, GetParameterCommand } = await import('@aws-sdk/client-ssm'); // provided by the Lambda runtime
const ssm = new SSMClient({});
const name = process.env.AUTH_MODE_PARAM;
export const handler = makeConfigHandler({
  readValue: async () => (await ssm.send(new GetParameterCommand({ Name: name }))).Parameter?.Value,
  fallback: process.env.AUTH_MODE_FALLBACK || 'both',
});
