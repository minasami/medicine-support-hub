// Turns the text the browser read from a prescription photo into medicine lines. Pure and deterministic: no network, no model.
// It splits lines and pulls out a dose, how often and for how long. A weak line is kept and marked low confidence
// (the patient can fix a wrong dose, but cannot fix a drug they never saw). Text with no usable line gives an empty list.
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const normalize = s => String(s ?? '').replace(/[٠-٩]/g, d => String(ARABIC_DIGITS.indexOf(d))).replace(/[\u200e\u200f\u202a-\u202e]/g, '');
const DOSE = /(\d+(?:[.,]\d+)?\s?(?:mg|mcg|µg|g|ml|iu|%|مجم|ملجم|جم|مل|وحدة)?)/i;
const FREQ = /(?:^|[\s,;:/(])(od|bd|bid|tid|qid|prn|once|twice|daily|يوميا|يوميًا|مرتين|ثلاث مرات|مرة)(?=$|[\s,;:/).])/i;
const DURATION = /(\d+\s?(?:d|day|days|wk|wks|week|weeks|يوم|ايام|أيام|اسبوع|أسبوع|اسابيع|أسابيع))(?=$|[\s,;:/).])/i;
// Lines that are paperwork rather than medicines.
const NOISE = /^(rx|dr\.?|doctor|date|name|age|sign(ature)?|clinic|tel|phone|دكتور|د\.|التاريخ|الاسم|السن|العمر|عيادة|تليفون|توقيع)\b/i;

export const LOW_CONFIDENCE = 0.8;

export function parsePrescriptionText(raw) {
  const lines = normalize(raw).split(/[\n\r;]+/).map(l => l.trim()).filter(Boolean).slice(0, 12);
  const medicines = [];
  for (const line of lines) {
    if (NOISE.test(line)) continue;
    const dose = line.match(DOSE)?.[0] ?? '';
    const freq = line.match(FREQ)?.[1] ?? '';
    const duration = line.match(DURATION)?.[1] ?? '';
    let name = line;
    for (const part of [duration, freq, dose]) if (part) name = name.replace(part, ' ');
    name = name.replace(/[^\p{L}\p{N}\s\-_/]/gu, ' ').replace(/\s+/g, ' ').trim();
    // Needs at least two letters; digits and symbols alone are not a drug.
    if ((name.match(/\p{L}/gu) ?? []).length < 2) continue;
    medicines.push({
      drug_name: name.slice(0, 256),
      dose: dose.slice(0, 128),
      frequency: freq.slice(0, 128),
      duration: duration.slice(0, 128),
      confidence: name.length >= 4 && dose ? 0.72 : 0.55,
    });
  }
  const average = medicines.length ? medicines.reduce((s, m) => s + m.confidence, 0) / medicines.length : null;
  return { medicines, average };
}
