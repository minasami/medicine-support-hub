import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCustomMessageHandler, messageKind, renderMessage } from '../lambda/custom-message.mjs';

const handler = makeCustomMessageHandler();

test('sign-up and resend get the confirm-your-email body, never the password wording', async () => {
  for (const source of ['CustomMessage_SignUp', 'CustomMessage_ResendCode']) {
    const out = await handler({ triggerSource: source, response: {} });
    assert.match(out.response.emailMessage, /confirm your email/i);
    assert.match(out.response.emailMessage, /تأكيد بريدك/);
    assert.ok(!/set a new password/i.test(out.response.emailMessage));
  }
});

test('the reset code keeps the set-a-new-password wording in both languages', async () => {
  const out = await handler({ triggerSource: 'CustomMessage_ForgotPassword', response: {} });
  assert.match(out.response.emailMessage, /Use it to set a new password/);
  assert.match(out.response.emailMessage, /تعيين كلمة مرور جديدة/);
  assert.ok(!/confirm your email/i.test(out.response.emailMessage));
});

test('both bodies carry the code placeholder and stay short', () => {
  for (const kind of ['signup', 'reset']) {
    const r = renderMessage(kind);
    assert.ok(r.emailMessage.includes('{####}'));
    assert.ok(r.emailMessage.split('\n').length <= 6);
  }
});

test('an unrelated trigger source is left alone', async () => {
  assert.equal(messageKind('CustomMessage_AdminCreateUser'), null);
  const event = { triggerSource: 'CustomMessage_AdminCreateUser', response: { emailSubject: 'x' } };
  const out = await handler(event);
  assert.equal(out.response.emailSubject, 'x');
});
