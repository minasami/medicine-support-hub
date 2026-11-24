import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveUnsupported } from "./appwrite-unsupported.ts";
import {
  PLATFORM_NOTIFICATIONS_BACKEND_ENABLED,
  PLATFORM_NOTIFICATION_ENDPOINTS,
  WEB_PUSH_VAPID_SETTINGS_PATH,
  isPlatformNotificationEndpoint,
  shouldAutoPromptNotifications,
  shouldLoadPlatformNotificationInbox,
  shouldRegisterWebPushSubscription,
  shouldShowNotificationBell,
} from "./platform-notifications.ts";

describe("platform notification backend availability", () => {
  it("does not call dead web-push RPCs, request permission, or show the web bell", () => {
    assert.equal(PLATFORM_NOTIFICATIONS_BACKEND_ENABLED, false);
    assert.equal(shouldLoadPlatformNotificationInbox(), false);
    assert.equal(shouldRegisterWebPushSubscription(), false);
    assert.equal(shouldShowNotificationBell(false), false);
    assert.equal(shouldAutoPromptNotifications(false), false);
    assert.equal(shouldShowNotificationBell(false, true), true);
    assert.equal(shouldRegisterWebPushSubscription(true), true);

    // Native Android still has a working Appwrite Messaging / FCM path.
    assert.equal(shouldShowNotificationBell(true), true);
    assert.equal(shouldAutoPromptNotifications(true), true);
    assert.equal(shouldLoadPlatformNotificationInbox(false), false);
  });

  it("identifies leftover push RPCs and tables, which still fail closed if called", () => {
    assert.equal(isPlatformNotificationEndpoint("/rest/v1/rpc/register_push_subscription"), true);
    assert.equal(isPlatformNotificationEndpoint("/rest/v1/rpc/unregister_push_subscription"), true);
    assert.equal(isPlatformNotificationEndpoint("/rest/v1/rpc/recent_platform_notifications"), true);
    assert.equal(
      isPlatformNotificationEndpoint("/rest/v1/user_notifications?select=id&limit=100"),
      true,
    );
    assert.equal(
      isPlatformNotificationEndpoint(`${WEB_PUSH_VAPID_SETTINGS_PATH}?select=value&key=eq.web_push_vapid_public_key&limit=1`),
      true,
    );
    assert.equal(isPlatformNotificationEndpoint("/rest/v1/rpc/search_medicine_encyclopedia_v4"), false);
    assert.equal(isPlatformNotificationEndpoint("/rest/v1/rpc/entity_engagement_summary"), false);

    const register = resolveUnsupported("/rest/v1/rpc/register_push_subscription", "POST");
    assert.equal(register.ok, false);
    if (!register.ok) {
      assert.match(
        register.error.message,
        /This action is not available yet \(POST \/rest\/v1\/rpc\/register_push_subscription\)\. Nothing was saved\./,
      );
    }

    for (const endpoint of [
      "/rest/v1/rpc/unregister_push_subscription",
      "/rest/v1/rpc/recent_platform_notifications",
    ]) {
      const write = resolveUnsupported(endpoint, "POST");
      assert.equal(write.ok, false, endpoint);
    }

    for (const endpoint of PLATFORM_NOTIFICATION_ENDPOINTS) {
      const write = resolveUnsupported(endpoint, "POST");
      assert.equal(write.ok, false, endpoint);
    }
  });
});
