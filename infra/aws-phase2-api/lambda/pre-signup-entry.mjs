import { makePreSignUpHandler } from './pre-signup.mjs';
const { SSMClient, GetParameterCommand } = await import('@aws-sdk/client-ssm'); // provided by the Lambda runtime
const ssm = new SSMClient({});
const name = process.env.SIGNUP_CONFIRMATION_PARAM;
const read = async () => (await ssm.send(new GetParameterCommand({ Name: name }))).Parameter?.Value;
export const handler = makePreSignUpHandler({
  readMode: name ? read : undefined,
  fallback: process.env.SIGNUP_CONFIRMATION_FALLBACK || 'auto',
  log: (...args) => console.warn('[pre-signup]', ...args),
});
