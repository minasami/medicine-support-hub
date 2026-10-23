// User-confirmed catalog interpretation: the left party made the product
// for Soul Pharma. A catalog identity is not a verified partner account.
export function soulCompanyParties(raw: string): { name: string; role: string }[] | null {
  const parts = raw.trim().split(/\s*>\s*/);
  const owner = (s: string) => /^soul[\s-]*pharma$/i.test(s.trim());
  if (parts.length === 1 && owner(parts[0])) return [{ name: "Soul Pharma", role: "trademark_owner" }];
  if (parts.length !== 2 || !owner(parts[1])) return null;
  const manufacturers: Record<string, string> = {
    medcare: "Med-Care", "med-care": "Med-Care", "med care": "Med-Care",
    smartec: "Smartec", "smartec for cosmetic": "Smartec",
    "evita for cosmetics": "Evita for Cosmetics", organix: "Organix",
  };
  const maker = manufacturers[parts[0].trim().toLowerCase()];
  if (!maker) return null;
  return [{ name: maker, role: "toll_manufacturer" }, { name: "Soul Pharma", role: "trademark_owner" }];
}
