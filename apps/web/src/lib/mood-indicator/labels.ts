import type { Mood } from "./core";

export const MOOD_LABELS: Record<Mood, [string, string]> = {
  anxiety: ["Anxiety", "القلق"],
  low_mood: ["Low mood", "انخفاض المزاج"],
  irritability: ["Irritability", "العصبية"],
  sleep_disruption: ["Sleep disruption", "اضطراب النوم"],
  euphoria: ["Euphoria / elevated mood", "النشوة / ارتفاع المزاج"],
};
