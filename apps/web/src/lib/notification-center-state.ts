/**
 * Pure state rules for the notification center (pwa-experience.tsx).
 * The center can be opened automatically (~3s after landing) or by the user (bell).
 * On compact/mobile screens the automatic open must use the NON-modal card: a modal
 * Vaul/Radix drawer locks body scroll, so the page behind it could not be scrolled.
 */
export type CenterState = { showCenter: boolean; centerIsAuto: boolean };

export const CLOSED: CenterState = { showCenter: false, centerIsAuto: false };

export function autoOpen(): CenterState {
  return { showCenter: true, centerIsAuto: true };
}

/**
 * Bell tap. On compact screens an auto-opened card is promoted to the full sheet on
 * the first tap; on desktop (card UI either way) the bell simply toggles, so a click
 * while the auto-card is open closes it.
 */
export function bellTap(s: CenterState, compact: boolean): CenterState {
  if (compact && s.showCenter && s.centerIsAuto) return { showCenter: true, centerIsAuto: false };
  return { showCenter: !s.showCenter, centerIsAuto: false };
}

export function dismiss(): CenterState {
  return CLOSED;
}

/** Modal bottom sheet: only on compact screens and only when the user opened it. */
export function isDrawerOpen(s: CenterState, compact: boolean): boolean {
  return compact && s.showCenter && !s.centerIsAuto;
}

/** Non-modal card: desktop always; compact screens only for the automatic prompt. */
export function isCardOpen(s: CenterState, compact: boolean): boolean {
  return s.showCenter && (!compact || s.centerIsAuto);
}
