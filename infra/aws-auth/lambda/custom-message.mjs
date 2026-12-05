// Cognito CustomMessage trigger.
//
// Why it exists: the pool has one verification template, and Cognito uses it for both the sign-up code and the
// reset code. That made the first email a new visitor receives say "use it to set a new password" — wrong, and
// confusing for someone who just created an account. This trigger gives each flow its own body, bilingual, and
// leaves the pool template as the fallback for any flow not listed here.

export const SIGNUP_SOURCES = ['CustomMessage_SignUp', 'CustomMessage_ResendCode', 'CustomMessage_VerifyUserAttribute'];

export const MESSAGES = {
  signup: {
    subject: 'MedS Hub - رمز التحقق / Your code',
    ar: ['رمز التحقق الخاص بك: {####}', 'أدخله في صفحة إنشاء الحساب لتأكيد بريدك.'],
    en: ['Your MedS Hub code is {####}', 'Enter it on the sign-up page to confirm your email.'],
  },
  reset: {
    subject: 'MedS Hub - رمز استعادة كلمة المرور / Reset code',
    ar: ['رمز استعادة كلمة المرور: {####}', 'استخدمه لتعيين كلمة مرور جديدة.'],
    en: ['Your MedS Hub reset code is {####}', 'Use it to set a new password.'],
  },
};

/** Which body a trigger source gets: "signup", "reset", or null when this trigger has nothing to say. */
export const messageKind = triggerSource => {
  const source = String(triggerSource ?? '');
  if (SIGNUP_SOURCES.includes(source)) return 'signup';
  if (source === 'CustomMessage_ForgotPassword') return 'reset';
  return null;
};

export const renderMessage = kind => {
  const m = MESSAGES[kind];
  if (!m) return null;
  return { emailSubject: m.subject, emailMessage: [...m.ar, '', ...m.en].join('\n') };
};

export const makeCustomMessageHandler = ({ log = () => {} } = {}) => async event => {
  const kind = messageKind(event?.triggerSource);
  if (!kind) {
    log('custom-message: leaving the pool template for', event?.triggerSource);
    return event;
  }
  const rendered = renderMessage(kind);
  event.response = event.response || {};
  event.response.emailSubject = rendered.emailSubject;
  event.response.emailMessage = rendered.emailMessage;
  return event;
};
