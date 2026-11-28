/**
 * Feature flag for the mood indicator. DEFAULT OFF.
 * VITE_MOOD_INDICATOR_ENABLED=true → medicine-page panel, /foods and /admin/mood-moderation are live.
 * Without it: no panel, no route, no network call, no table touched. The Appwrite tables and the
 * mood-indicator-service function do not exist until the owner approves them.
 */
const env = () => ((import.meta as any).env ?? {}) as Record<string, string | boolean | undefined>;
export function moodIndicatorEnabled(): boolean {
  return String(env().VITE_MOOD_INDICATOR_ENABLED ?? "") === "true";
}
