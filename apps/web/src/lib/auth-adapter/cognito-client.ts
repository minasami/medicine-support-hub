/**
 * Dependency-free Cognito client (public app client, no secret) over the Cognito Identity Provider JSON API.
 * Used by the auth adapter when the runtime switch is "cognito" or "both". Nothing here imports Appwrite.
 *
 * Sign-in uses USER_PASSWORD_AUTH over TLS (no SRP library). Imported users are in RESET_REQUIRED, so signIn() throws
 * CognitoError code "PasswordResetRequiredException" and the UI sends them to the emailed-code reset flow
 * (startReset -> confirmReset). Tokens are kept by the caller (see session store in the adapter), never logged.
 */
export type CognitoConfig = { region: string; clientId: string; fetchImpl?: typeof fetch; domain?: string };
export type CognitoTokens = { idToken: string; accessToken: string; refreshToken?: string; expiresAt: number };

export class CognitoError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "CognitoError";
    this.code = code;
  }
}

type Json = Record<string, unknown>;

async function call(cfg: CognitoConfig, target: string, body: Json): Promise<Json> {
  const doFetch = cfg.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await doFetch(`https://cognito-idp.${cfg.region}.amazonaws.com/`, {
      method: "POST",
      headers: { "content-type": "application/x-amz-json-1.1", "x-amz-target": `AWSCognitoIdentityProviderService.${target}` },
      body: JSON.stringify(body),
    });
  } catch {
    throw new CognitoError("NetworkError", "Network error");
  }
  const data = (await res.json().catch(() => ({}))) as Json;
  if (!res.ok) {
    const raw = String(data.__type ?? "Error");
    throw new CognitoError(raw.split("#").pop() || "Error", String(data.message ?? data.Message ?? "Request failed"));
  }
  return data;
}

function tokensFrom(result: Json | undefined, now: number, keepRefresh?: string): CognitoTokens {
  const r = (result ?? {}) as { IdToken?: string; AccessToken?: string; RefreshToken?: string; ExpiresIn?: number };
  if (!r.IdToken || !r.AccessToken) throw new CognitoError("UnexpectedResponse", "Missing tokens");
  return {
    idToken: r.IdToken,
    accessToken: r.AccessToken,
    refreshToken: r.RefreshToken ?? keepRefresh,
    expiresAt: now + (r.ExpiresIn ?? 3600) * 1000,
  };
}

/** Hosted UI base URL, e.g. https://meds-hub.auth.us-east-1.amazoncognito.com. Empty when the stack has no domain. */
export function hostedUiBase(cfg: CognitoConfig): string {
  return (cfg.domain ?? "").replace(/\/+$/, "");
}

/**
 * Where to send the browser for a federated (Google) sign-in through the hosted UI. `state` comes back on the
 * redirect and the caller compares it with the value it stored, so a forged callback cannot sign anyone in.
 */
export function hostedSignInUrl(cfg: CognitoConfig, opts: { redirectUri: string; state: string; identityProvider?: string }): string {
  const base = hostedUiBase(cfg);
  if (!base) throw new CognitoError("HostedDomainMissing", "Cognito hosted domain is not configured");
  const url = new URL(`${base}/oauth2/authorize`);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", cfg.clientId);
  url.searchParams.set("redirect_uri", opts.redirectUri);
  url.searchParams.set("scope", "openid email profile aws.cognito.signin.user.admin");
  url.searchParams.set("state", opts.state);
  if (opts.identityProvider) url.searchParams.set("identity_provider", opts.identityProvider);
  return url.toString();
}

/**
 * Exchanges the ?code= the hosted UI returned for tokens. The app client is public, so no secret is involved: the
 * code is single-use and only valid with the same redirect_uri.
 */
export async function exchangeCode(cfg: CognitoConfig, code: string, redirectUri: string, now = Date.now()): Promise<CognitoTokens> {
  const base = hostedUiBase(cfg);
  if (!base) throw new CognitoError("HostedDomainMissing", "Cognito hosted domain is not configured");
  const doFetch = cfg.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await doFetch(`${base}/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", client_id: cfg.clientId, code: code.trim(), redirect_uri: redirectUri }).toString(),
    });
  } catch {
    throw new CognitoError("NetworkError", "Network error");
  }
  const data = (await res.json().catch(() => ({}))) as Json;
  if (!res.ok) {
    const kind = String((data as { error?: string }).error ?? "Error");
    throw new CognitoError(kind, String((data as { error_description?: string }).error_description ?? "Token request failed"));
  }
  const d = data as { id_token?: string; access_token?: string; refresh_token?: string; expires_in?: number };
  return tokensFrom({ IdToken: d.id_token, AccessToken: d.access_token, RefreshToken: d.refresh_token, ExpiresIn: d.expires_in }, now);
}

export async function signIn(cfg: CognitoConfig, email: string, password: string, now = Date.now()): Promise<CognitoTokens> {
  const data = await call(cfg, "InitiateAuth", {
    AuthFlow: "USER_PASSWORD_AUTH",
    ClientId: cfg.clientId,
    AuthParameters: { USERNAME: email.trim().toLowerCase(), PASSWORD: password },
  });
  if (data.ChallengeName) throw new CognitoError("ChallengeRequired", String(data.ChallengeName));
  return tokensFrom(data.AuthenticationResult as Json, now);
}

export async function refresh(cfg: CognitoConfig, refreshToken: string, now = Date.now()): Promise<CognitoTokens> {
  const data = await call(cfg, "InitiateAuth", {
    AuthFlow: "REFRESH_TOKEN_AUTH",
    ClientId: cfg.clientId,
    AuthParameters: { REFRESH_TOKEN: refreshToken },
  });
  return tokensFrom(data.AuthenticationResult as Json, now, refreshToken);
}

export type Delivery = { destination?: string; medium?: string };

/** Cognito's CodeDeliveryDetails, reduced to what a screen can honestly report. */
function deliveryFrom(data: Json): Delivery | undefined {
  const raw = data.CodeDeliveryDetails as Json | undefined;
  if (!raw) return undefined;
  const destination = typeof raw.Destination === "string" ? raw.Destination : undefined;
  const medium = typeof raw.DeliveryMedium === "string" ? raw.DeliveryMedium : undefined;
  return destination || medium ? { destination, medium } : undefined;
}

/**
 * Creates the account. `delivery` is set only when Cognito says it queued a confirmation code, so the caller can
 * refuse to show "check your email" when nothing went out. The name the form already asks for goes to the pool as
 * the standard `name` attribute: it is what an employer sees on an application, so a person who signs up and applies
 * straight away must reach them as themselves rather than as "A candidate". The phone stays in the profile row.
 */
export async function signUp(cfg: CognitoConfig, email: string, password: string, name?: string): Promise<{ userConfirmed: boolean; delivery?: Delivery }> {
  const attributes = [{ Name: "email", Value: email.trim().toLowerCase() }];
  if (name && name.trim()) attributes.push({ Name: "name", Value: name.trim().slice(0, 200) });
  const data = await call(cfg, "SignUp", { ClientId: cfg.clientId, Username: email.trim().toLowerCase(), Password: password, UserAttributes: attributes });
  return { userConfirmed: data.UserConfirmed === true, delivery: deliveryFrom(data) };
}

export async function confirmSignUp(cfg: CognitoConfig, email: string, code: string): Promise<void> {
  await call(cfg, "ConfirmSignUp", { ClientId: cfg.clientId, Username: email.trim().toLowerCase(), ConfirmationCode: code.trim() });
}

/** Asks Cognito to send a fresh sign-up confirmation code. Returns the delivery details Cognito reported. */
export async function resendConfirmationCode(cfg: CognitoConfig, email: string): Promise<Delivery | undefined> {
  const data = await call(cfg, "ResendConfirmationCode", { ClientId: cfg.clientId, Username: email.trim().toLowerCase() });
  return deliveryFrom(data);
}

/**
 * Asks Cognito to email a 6-digit reset code. Never reveals whether the address exists (the pool has
 * PreventUserExistenceErrors). The returned delivery details are the only evidence a code actually went out.
 */
export async function startReset(cfg: CognitoConfig, email: string): Promise<Delivery | undefined> {
  const data = await call(cfg, "ForgotPassword", { ClientId: cfg.clientId, Username: email.trim().toLowerCase() });
  return deliveryFrom(data);
}

export async function confirmReset(cfg: CognitoConfig, email: string, code: string, newPassword: string): Promise<void> {
  await call(cfg, "ConfirmForgotPassword", { ClientId: cfg.clientId, Username: email.trim().toLowerCase(), ConfirmationCode: code.trim(), Password: newPassword });
}

/** Changes the password of the signed-in user. Needs the access token, never a stored hash. */
export async function changePassword(cfg: CognitoConfig, accessToken: string, currentPassword: string, newPassword: string): Promise<void> {
  await call(cfg, "ChangePassword", { AccessToken: accessToken, PreviousPassword: currentPassword, ProposedPassword: newPassword });
}

/** Deletes the signed-in user from the pool (self-service). Needs the access token. Throws if Cognito refuses. */
export async function deleteUser(cfg: CognitoConfig, accessToken: string): Promise<void> {
  await call(cfg, "DeleteUser", { AccessToken: accessToken });
}

/** Revokes the refresh token server-side, then the caller drops its local copy. Failure is not fatal. */
export async function signOut(cfg: CognitoConfig, accessToken: string): Promise<void> {
  await call(cfg, "GlobalSignOut", { AccessToken: accessToken }).catch(() => undefined);
}

/** Claims the web needs (id, email, owner id). Decodes only; the API authorizer is what verifies the signature. */
export function claimsFromIdToken(idToken: string): { id: string; email?: string } | null {
  try {
    const part = idToken.split(".")[1];
    const json = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=")));
    const id = String(json["custom:appwrite_id"] || json.sub || "");
    return id ? { id, email: typeof json.email === "string" ? json.email : undefined } : null;
  } catch {
    return null;
  }
}

/** Friendly reasons for the UI. Arabic and English, short and plain. Unknown codes get a generic message. */
export function reasonFor(code: string): { ar: string; en: string; reset?: boolean } {
  switch (code) {
    case "PasswordResetRequiredException":
      return { ar: "لازم تعيّن كلمة مرور جديدة. هنبعتلك رمز على الإيميل.", en: "Please set a new password. We will email you a code.", reset: true };
    case "NotAuthorizedException":
    case "UserNotFoundException":
      return { ar: "الإيميل أو كلمة المرور غير صحيحة.", en: "Wrong email or password." };
    case "CodeMismatchException":
      return { ar: "الرمز غير صحيح.", en: "That code is not right." };
    case "ExpiredCodeException":
      return { ar: "انتهت صلاحية الرمز. اطلب رمز جديد.", en: "That code expired. Ask for a new one." };
    case "InvalidPasswordException":
      return { ar: "كلمة المرور ضعيفة. استخدم 10 أحرف على الأقل وأرقام.", en: "Password too weak. Use at least 10 characters with a number." };
    case "LimitExceededException":
    case "TooManyRequestsException":
    case "TooManyFailedAttemptsException":
      return { ar: "محاولات كتير. استنى شوية وجرب تاني.", en: "Too many tries. Wait a bit and try again." };
    case "NetworkError":
      return { ar: "مشكلة في الاتصال. جرب تاني.", en: "Connection problem. Try again." };
    default:
      return { ar: "حصلت مشكلة. جرب تاني.", en: "Something went wrong. Try again." };
  }
}
