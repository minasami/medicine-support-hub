/**
 * Pure B2B pilot navigation helpers (no env access) so unit tests can cover
 * flag-off vs flag-on without import.meta. Callers pass b2bPilotEnabled().
 *
 * When the flag is off, dead /marketplace entries are omitted rather than left
 * pointing at the legacy unavailable page.
 */
export const B2B_REGISTER_PATH = "/b2b/register";
export const COMPANY_B2B_PATH = "/company/b2b";
export const CONNECTOR_BUSINESS_PATH = "/connector/business";
export const DEAD_MARKETPLACE_PATH = "/marketplace";
export const DEAD_ADMIN_MARKETPLACE_PATH = "/admin/marketplace";

export const B2B_PUBLIC_NAV = {
  href: B2B_REGISTER_PATH,
  labelEn: "B2B order requests",
  labelAr: "طلبات التوريد",
} as const;

export const B2B_DISCOVERY_COPY = {
  id: "marketplace",
  href: B2B_REGISTER_PATH,
  titleEn: "B2B order requests",
  titleAr: "طلبات التوريد",
  descEn:
    "Pharmacies and distributors can register and send an order request to a company. Medicine Support Hub does not sell or dispense medicines.",
  descAr:
    "يمكن للصيدليات والمخازن التسجيل وإرسال طلب توريد إلى الشركة. منصة دعم الدواء لا تبيع الأدوية ولا تصرفها.",
  badgeEn: "Pilot",
  badgeAr: "تجربة",
  metricEn: "Request only",
  metricAr: "طلب فقط",
} as const;

export function publicB2bNavItem(enabled: boolean) {
  return enabled ? { ...B2B_PUBLIC_NAV } : null;
}

/** Insert `extra` after `afterId` when it is provided; otherwise return a copy of items. */
export function insertAfterId<T extends { id: string }>(
  items: readonly T[],
  afterId: string,
  extra: T | null,
): T[] {
  if (!extra) return [...items];
  const index = items.findIndex((item) => item.id === afterId);
  if (index < 0) return [...items, extra];
  return [...items.slice(0, index + 1), extra, ...items.slice(index + 1)];
}

/** Company-team inbox. Not for the public top nav — only account / workspace. */
export const COMPANY_B2B_NAV = {
  href: COMPANY_B2B_PATH,
  labelEn: "Company order requests",
  labelAr: "طلبات توريد الشركة",
} as const;

export function companyB2bNavItem(enabled: boolean) {
  return enabled ? { ...COMPANY_B2B_NAV } : null;
}

/**
 * Swap a dead /marketplace href for the B2B registration entry when the pilot
 * is on; drop the item when the pilot is off so it does not lead to an
 * unavailable page.
 */
export function replaceDeadMarketplaceHref<T extends { href: string }>(
  items: readonly T[],
  enabled: boolean,
  replace: (item: T) => T = (item) => ({ ...item, href: B2B_REGISTER_PATH }),
): T[] {
  return items.flatMap((item) => {
    if (item.href !== DEAD_MARKETPLACE_PATH) return [item];
    if (!enabled) return [];
    return [replace(item)];
  });
}

/** Hide the legacy /admin/marketplace nav item; the route itself is kept. */
export function withoutDeadAdminMarketplace<T extends { href: string }>(
  items: readonly T[],
): T[] {
  return items.filter((item) => item.href !== DEAD_ADMIN_MARKETPLACE_PATH);
}
