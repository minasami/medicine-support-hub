// Cognito PreSignUp trigger.
//
// Why it exists: the pool requires a confirmation code by email, and no mail can be delivered until the sending
// domain is verified and production access is granted. Until then a new visitor could create an account and never
// finish signing up. This trigger confirms the account at sign-up instead.
//
// One value decides, so flipping back to verified email is a single edit: the SSM parameter
// /meds-hub/signup-confirmation, "auto" (confirm now) or "email" (leave Cognito to send the code).
//
// It deliberately does NOT set autoVerifyEmail: confirming an address nobody proved is a claim we cannot make.
// The account is usable; the address stays unverified until a real verification happens.

export const SIGNUP_CONFIRMATION_MODES = ['auto', 'email'];

/** "auto" | "email" | null (unusable input). */
export const parseSignupConfirmation = raw => {
  const value = String(raw ?? '').trim().toLowerCase();
  return SIGNUP_CONFIRMATION_MODES.includes(value) ? value : null;
};

export const makePreSignUpHandler = ({ readMode, fallback = 'auto', log = () => {} }) => async event => {
  let mode = parseSignupConfirmation(fallback) ?? 'auto';
  if (readMode) {
    try {
      const parsed = parseSignupConfirmation(await readMode());
      if (parsed) mode = parsed;
    } catch (err) {
      // Never block a sign-up because a parameter read failed: fall back to the mode the deployment chose.
      log('signup-confirmation read failed, using fallback', mode, err?.message);
    }
  }
  if (mode === 'auto') {
    event.response = event.response || {};
    event.response.autoConfirmUser = true;
  }
  return event;
};
