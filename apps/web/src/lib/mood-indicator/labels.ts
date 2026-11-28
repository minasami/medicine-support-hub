import type { Mood } from "./core";

export const MOOD_LABELS: Record<Mood, [string, string]> = {
  anxiety: ["Anxiety", "القلق"],
  low_mood: ["Low mood", "انخفاض المزاج"],
  irritability: ["Irritability", "العصبية"],
  sleep_disruption: ["Sleep disruption", "اضطراب النوم"],
  euphoria: ["Euphoria / elevated mood", "النشوة / ارتفاع المزاج"],
};

/** Safe lookup for values that come from the database. */
export function moodLabel(mood: string): [string, string] {
  return Object.hasOwn(MOOD_LABELS, mood) ? MOOD_LABELS[mood as Mood] : [mood, mood];
}
