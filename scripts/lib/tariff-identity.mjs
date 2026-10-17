// Compare a reviewed export to the live document before constructing any price patch.
// Preserve punctuation: 0.5 mg and 05 mg, or different pack syntax, must not collapse.
const text = value => String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const key = value => value == null ? '' : String(value);
export function identityMismatch(exported, live, product, matchedKeys) {
  for (const field of ['$id', 'canonical_id']) {
    if (key(exported[field]) !== key(live[field])) return field;
  }
  for (const field of ['name_en', 'name_ar', 'strength', 'dosage_form', 'form', 'pack', 'registration_no']) {
    if (text(exported[field]) !== text(live[field])) return field;
  }
  // Recheck the exact name key(s) that produced the original match, not a new alias.
  const normalizedName = value => String(value || '').toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/gi, ' ').replace(/\s+/g, ' ').trim();
  if (!matchedKeys?.length) return 'matched_key';
  for (const field of matchedKeys) {
    if (!normalizedName(product[field]) || normalizedName(product[field]) !== normalizedName(live[field])) return field;
  }
  for (const field of ['strength', 'pack', 'registration_no', 'dosage_form', 'form']) {
    if (product[field] && normalizedName(product[field]) !== normalizedName(live[field])) return field;
  }
  return null;
}
