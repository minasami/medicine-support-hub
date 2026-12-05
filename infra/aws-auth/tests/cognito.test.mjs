import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const tpl = await readFile(new URL('../cognito.yaml', import.meta.url), 'utf8');

test('pool is retained, deletion-protected, email-only, no secrets in the template', () => {
  assert.match(tpl, /DeletionPolicy: Retain/);
  assert.match(tpl, /DeletionProtection: ACTIVE/);
  assert.match(tpl, /UsernameAttributes: \[email\]/);
  assert.match(tpl, /GoogleClientSecret: \{Type: String, Default: '', NoEcho: true\}/);
  assert.ok(!tpl.includes('AWS::SecretsManager'));
});

test('web client: public client, password-over-TLS flow only (no admin flows), no existence leaks, token revocation on', () => {
  assert.match(tpl, /GenerateSecret: false/);
  assert.match(tpl, /PreventUserExistenceErrors: ENABLED/);
  assert.match(tpl, /ExplicitAuthFlows: \[ALLOW_USER_PASSWORD_AUTH, ALLOW_REFRESH_TOKEN_AUTH\]/);
  assert.ok(!tpl.includes('ALLOW_ADMIN_USER_PASSWORD_AUTH') && !tpl.includes('ALLOW_CUSTOM_AUTH'));
  assert.match(tpl, /EnableTokenRevocation: true/);
});

test('appwrite id is carried as an immutable custom attribute that the authorizer maps to the owner id', () => {
  assert.match(tpl, /Name: appwrite_id, AttributeDataType: String, Mutable: false/);
});

test('the sign-up pre-sign-up trigger is optional and attached only when its arn is supplied', () => {
  assert.match(tpl, /PreSignUpLambdaArn:\n    Type: String\n    Default: ''/);
  assert.match(tpl, /UsePreSignUp: !Not \[!Equals \[!Ref PreSignUpLambdaArn, ''\]\]/);
  assert.match(tpl, /LambdaConfig: !If\n        - UseAnyTrigger\n        - PreSignUp: !If \[UsePreSignUp, !Ref PreSignUpLambdaArn, !Ref 'AWS::NoValue'\]/);
});

test('the pool template is the sign-up fallback: bilingual, short, and it never asks for a new password', () => {
  const m = tpl.match(/VerificationMessageTemplate:[\s\S]*?EmailMessage: \|-\n([\s\S]*?)\n      AdminCreate/)[1];
  assert.match(m, /\{####\}/);
  assert.match(m, /[\u0600-\u06FF]/);
  assert.match(m, /confirm your email/);
  assert.ok(!/set a new password/i.test(m));
  assert.ok(m.split('\n').length <= 8);
});

test('the custom-message trigger is optional and attached beside the pre-sign-up trigger', () => {
  assert.match(tpl, /CustomMessageLambdaArn:\n    Type: String\n    Default: ''/);
  assert.match(tpl, /UseCustomMessage: !Not \[!Equals \[!Ref CustomMessageLambdaArn, ''\]\]/);
  assert.match(tpl, /UseAnyTrigger: !Or \[!Condition UsePreSignUp, !Condition UseCustomMessage\]/);
  assert.match(tpl, /CustomMessage: !If \[UseCustomMessage, !Ref CustomMessageLambdaArn, !Ref 'AWS::NoValue'\]/);
});
