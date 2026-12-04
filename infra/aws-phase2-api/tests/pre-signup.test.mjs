import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePreSignUpHandler, parseSignupConfirmation } from '../lambda/pre-signup.mjs';

const event = () => ({ triggerSource: 'PreSignUp_SignUp', response: {} });

test('parseSignupConfirmation accepts only the two known values', () => {
  assert.equal(parseSignupConfirmation('auto'), 'auto');
  assert.equal(parseSignupConfirmation(' EMAIL '), 'email');
  assert.equal(parseSignupConfirmation('yes'), null);
  assert.equal(parseSignupConfirmation(undefined), null);
});

test('auto mode confirms the account and never claims the address is verified', async () => {
  const handler = makePreSignUpHandler({ readMode: async () => 'auto' });
  const out = await handler(event());
  assert.equal(out.response.autoConfirmUser, true);
  assert.notEqual(out.response.autoVerifyEmail, true);
});

test('email mode leaves the account unconfirmed so Cognito sends the code', async () => {
  const handler = makePreSignUpHandler({ readMode: async () => 'email' });
  const out = await handler(event());
  assert.notEqual(out.response.autoConfirmUser, true);
});

test('a failed parameter read falls back instead of blocking the sign-up', async () => {
  const handler = makePreSignUpHandler({ readMode: async () => { throw new Error('ssm down'); }, fallback: 'auto' });
  const out = await handler(event());
  assert.equal(out.response.autoConfirmUser, true);
});

test('the deployment fallback decides when no parameter is wired', async () => {
  const auto = await makePreSignUpHandler({ fallback: 'auto' })(event());
  assert.equal(auto.response.autoConfirmUser, true);
  const email = await makePreSignUpHandler({ fallback: 'email' })(event());
  assert.notEqual(email.response.autoConfirmUser, true);
});
