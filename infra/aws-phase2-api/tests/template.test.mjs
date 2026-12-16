// Static checks on template.yaml: every handler route is wired with the authorizer, and no paid networking is added.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { ROUTES } from '../handler.mjs';
const tpl = await readFile(new URL('../template.yaml', import.meta.url), 'utf8');

test('routes in template match handler ROUTES (+ the public GET /config) and all API routes use the custom authorizer', () => {
  // Two routes are served by their own Lambda, not by handler.mjs: the public config route and
  // program availability (its own integration, its own service token). They are asserted separately below
  // rather than being compared against ROUTES, which only lists what the main handler answers.
  const routeLines = tpl.split('\n').filter(l => l.includes('RouteKey:'));
  const ownIntegration = l => l.includes('ProgramAvailabilityIntegration');
  const mainLines = routeLines.filter(l => !ownIntegration(l));
  const keys = mainLines.map(l => l.match(/RouteKey: '([^']+)'/)[1]);
  assert.deepEqual(keys.filter(k => k !== 'GET /config').sort(), [...ROUTES].sort());
  assert.equal(keys.filter(k => k === 'GET /config').length, 1);
  for (const l of mainLines) {
    if (l.includes("'GET /config'")) assert.ok(l.includes('AuthorizationType: NONE'));
    else assert.ok(l.includes('AuthorizationType: CUSTOM') && l.includes('AuthorizerId: !Ref Authorizer'));
  }
  const program = routeLines.filter(ownIntegration);
  assert.equal(program.length, 1);
  assert.ok(program[0].includes("'GET /v2/program/availability'"));
  assert.ok(program[0].includes('AuthorizationType: NONE'));
  assert.ok(!ROUTES.includes('GET /v2/program/availability'));
});

test('runtime auth switch: SSM parameter, least-privilege read access, config Lambda has no VPC and no DB env', () => {
  assert.match(tpl, /Name: \/meds-hub\/auth-backend/);
  // One least-privilege read per parameter: auth-backend, storage-config and signup-confirmation. No wildcards.
  assert.equal((tpl.match(/Action: ssm:GetParameter,/g) || []).length, 3);
  assert.match(tpl, /Name: \/meds-hub\/signup-confirmation/);
  assert.match(tpl, /SIGNUP_CONFIRMATION_PARAM: \/meds-hub\/signup-confirmation/);
  const pre = tpl.slice(tpl.indexOf('  PreSignUpFn:'), tpl.indexOf('  PreSignUpPermission:'));
  assert.ok(!pre.includes('VpcConfig'));
  // The config Lambda's own resource block: stop at the next top-level key, because other functions
  // (program availability) sit between it and ApiFn and do legitimately have a VPC and a DB.
  const cfgStart = tpl.indexOf('  ConfigFn:');
  const cfgEnd = tpl.slice(cfgStart + 1).search(/\n  [A-Za-z0-9]+:\n/);
  const cfg = tpl.slice(cfgStart, cfgStart + 1 + cfgEnd);
  assert.ok(!cfg.includes('VpcConfig') && !cfg.includes('DB_HOST'));
  assert.match(tpl, /AUTH_MODE_PARAM: \/meds-hub\/auth-backend/);
});

test('no NAT gateway, interface endpoints, RDS Proxy, new DB instance, EIP or secrets', () => {
  for (const t of ['AWS::EC2::NatGateway', 'AWS::EC2::VPCEndpoint', 'AWS::RDS::DBProxy', 'AWS::RDS::DBInstance', 'AWS::EC2::EIP', 'AWS::SecretsManager::Secret'])
    assert.ok(!tpl.includes(t), t);
  assert.match(tpl, /Enabled:\n\s+Type: String\n\s+Default: 'false'/);
  assert.match(tpl, /AuthMode:\n\s+Type: String\n\s+Default: appwrite/);
});

test('authorizer env carries the Cognito pool id and the placeholder says why it denies', () => {
  const fn = tpl.slice(tpl.indexOf('  AuthorizerFn:'), tpl.indexOf('  ConfigLogs:'));
  // The Cognito verifier reads env.COGNITO_USER_POOL_ID; a stack update that drops it 403s every signed-in call.
  assert.match(fn, /COGNITO_USER_POOL_ID: !If \[CognitoEnabled, !Ref CognitoUserPoolId, ''\]/);
  assert.match(fn, /PLACEHOLDER code is deployed/);
  assert.ok(fn.includes('isAuthorized: false'));
});
