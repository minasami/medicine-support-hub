// Static checks on template.yaml: every handler route is wired with the authorizer, and no paid networking is added.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { ROUTES } from '../handler.mjs';
const tpl = await readFile(new URL('../template.yaml', import.meta.url), 'utf8');

test('routes in template match handler ROUTES and all use the custom authorizer', () => {
  const keys = [...tpl.matchAll(/RouteKey: '([^']+)'/g)].map(m => m[1]);
  assert.deepEqual([...keys].sort(), [...ROUTES].sort());
  const routeLines = tpl.split('\n').filter(l => l.includes('RouteKey:'));
  assert.ok(routeLines.every(l => l.includes('AuthorizationType: CUSTOM') && l.includes('AuthorizerId: !Ref Authorizer')));
});

test('no NAT gateway, interface endpoints, RDS Proxy, new DB instance, EIP or secrets', () => {
  for (const t of ['AWS::EC2::NatGateway', 'AWS::EC2::VPCEndpoint', 'AWS::RDS::DBProxy', 'AWS::RDS::DBInstance', 'AWS::EC2::EIP', 'AWS::SecretsManager::Secret'])
    assert.ok(!tpl.includes(t), t);
  assert.match(tpl, /Enabled:\n\s+Type: String\n\s+Default: 'false'/);
  assert.match(tpl, /AuthMode:\n\s+Type: String\n\s+Default: appwrite/);
});
