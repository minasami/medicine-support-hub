/**
 * The sitewide web notification bell used leftover Supabase RPCs
 * (`register_push_subscription`, `unregister_push_subscription`,
 * `recent_platform_notifications`) and tables (`user_notifications`,
 * `notification_preferences`, `push_subscriptions`, plus the VAPID key
 * in `platform_public_settings`). Those paths are not implemented on
 * Appwrite: patient-auth's adapter throws AppwriteUnsupportedError for
 * the register POST, which painted
 * "This action is not available yet (POST /rest/v1/rpc/register_push_subscription).
 * Nothing was saved." after Enable notifications, and requested browser
 * permission before the save failed.
 *
 * What already exists on Appwrite is a *native Android* path only:
 * Messaging provider `fcm-android`, collection `fcm_tokens`, function
 * `sendPush`, and `account.createPushTarget` in appwrite-push.ts.
 * There is no web-push / VAPID Messaging provider and no inbox
 * collection for platform announcements. Do not invent a successful
 * subscribe, do not call the dead /rest/v1 endpoints, and do not
 * request Notification.permission when nothing can be saved.
 *
 * Flip this flag only when a real Appwrite web-push + inbox backend exists.
 */
export const PLATFORM_NOTIFICATIONS_BACKEND_ENABLED = false;

export const PLATFORM_NOTIFICATION_ENDPOINTS = [
  "/rest/v1/rpc/register_push_subscription",
  "/rest/v1/rpc/unregister_push_subscription",
  "/rest/v1/rpc/recent_platform_notifications",
  "/rest/v1/user_notifications",
  "/rest/v1/notification_preferences",
  "/rest/v1/push_subscriptions",
  "/rest/v1/notification_campaigns",
] as const;

/** VAPID public-key lookup used only by the leftover web-push flow. */
export const WEB_PUSH_VAPID_SETTINGS_PATH = "/rest/v1/platform_public_settings";

export function isPlatformNotificationsBackendEnabled(): boolean {
  return PLATFORM_NOTIFICATIONS_BACKEND_ENABLED;
}

export function isPlatformNotificationEndpoint(path: string): boolean {
  const normalized = String(path || "").split("?")[0];
  const endpoints = [...PLATFORM_NOTIFICATION_ENDPOINTS, WEB_PUSH_VAPID_SETTINGS_PATH];
  return endpoints.some((endpoint) => normalized === endpoint || normalized.startsWith(`${endpoint}/`));
}

export function shouldLoadPlatformNotificationInbox(
  enabled = isPlatformNotificationsBackendEnabled(),
): boolean {
  return enabled;
}

export function shouldRegisterWebPushSubscription(
  enabled = isPlatformNotificationsBackendEnabled(),
): boolean {
  return enabled;
}

/**
 * The floating bell and inbox popup on web only make sense when the
 * leftover inbox / VAPID backend works. Native (Capacitor) keeps the
 * bell so visitors can still enable OS / FCM notifications.
 */
export function shouldShowNotificationBell(
  isNative: boolean,
  enabled = isPlatformNotificationsBackendEnabled(),
): boolean {
  return isNative || enabled;
}

export function shouldAutoPromptNotifications(
  isNative: boolean,
  enabled = isPlatformNotificationsBackendEnabled(),
): boolean {
  return isNative || enabled;
}
