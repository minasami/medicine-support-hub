import { makeAuthorizer, makeDynamicAuthorizer, makeModeProvider, verifiersFromEnv } from './auth.mjs';
// Auth mode: AUTH_MODE_PARAM (SSM parameter name) is read at runtime and cached 30 s, so the mode can be flipped
// without a deploy. AUTH_MODE is the fallback if the parameter cannot be read. Values: appwrite | cognito | both.
// Without AUTH_MODE_PARAM the mode is fixed from AUTH_MODE (appwrite default | cognito | appwrite,cognito | both).
const param = process.env.AUTH_MODE_PARAM;
let handlerImpl;
if (param) {
  const { SSMClient, GetParameterCommand } = await import('@aws-sdk/client-ssm'); // provided by the Lambda runtime
  const ssm = new SSMClient({});
  const readValue = async () => (await ssm.send(new GetParameterCommand({ Name: param }))).Parameter?.Value;
  handlerImpl = makeDynamicAuthorizer({ getModes: makeModeProvider({ readValue, fallback: process.env.AUTH_MODE || 'appwrite' }) });
} else {
  handlerImpl = makeAuthorizer({ verifiers: verifiersFromEnv() });
}
export const handler = handlerImpl;
