/**
 * Clinical admission for catalogue rows.
 *
 * One question, one answer: may this row take part in a clinical path — be matched against an
 * interaction rule, be offered as an alternative to another medicine, or be given dosing guidance?
 *
 * This is deliberately not a product taxonomy. `classifyProductType` in product-type.ts answers
 * "what is this product", for the UI, and it has a nine-way answer with `default_medicine` at
 * confidence 0.5 — a row it cannot read is called a medicine. That default is fine for a label and
 * wrong for a safety gate. This module has one job and refuses by default.
 *
 * Why a separate flag is needed at all: the catalogue (85,920 rows, live, 20 Dec 2026) is
 * substantially a market price list. Counts, the rule table and the accuracy against a person reading
 * the rows are in docs/clinical-classification.md. No field states what a row is. `scientific_name` looks like the
 * strongest signal we own, and it is the strongest — but it is polluted in both directions:
 *
 *   - 14,423 rows carry the literal placeholder "Active Ingredient" (plus ~250 "SUN PROTECTION
 *     FORMULA", "MILK FORMULA STAGE 1" and similar), so an ingredient being present proves nothing;
 *   - consumer products carry their INCI ingredient list in the same field: "ARGAN OIL+BIOTIN+
 *     CAVIAR+CAFFEINE" on a shampoo, "AVOBENZONE+OCTOCRYLENE+ZINC OXIDE" on a sunscreen.
 *
 * So a real ingredient is necessary for clinical use but not sufficient to call a row a medicine.
 * The order below is ingredient first (it is the strongest evidence we own), then category, then
 * name — with a consumer veto that overrides an ingredient list, because an INCI list on a shampoo
 * is the exact case the ingredient field cannot tell apart from a drug.
 *
 * Two definitions decide every count in the report, so they are stated rather than implied:
 *
 *   - "medicine" means a product whose action comes from a substance: a drug, or a supplement taken
 *     for a pharmacological effect (iron, vitamin D, a multivitamin). A cosmetic, fragrance, personal
 *     care item, food, device or household product is not a medicine, even when it lists ingredients.
 *   - "eligible" means medicine AND a resolvable active ingredient. A medicine whose ingredient is
 *     missing or is a 17-substance marketing list is still a medicine; it is simply not usable
 *     clinically yet, and it belongs in the review backlog.
 *
 * The default is refusal. Anything unclassified is barred. The database enforces the same default
 * (clinical_class NOT NULL DEFAULT 'unclassified'), so a row that arrives without passing through
 * this module cannot enter a clinical path by omission.
 */
import { parseStrength } from "./catalog-strength.ts";
import { ingredientKeysFromScientificName } from "./interactions/keys.ts";
import { isPlaceholderValue } from "./product-type.ts";

/**
 * Bump when a rule changes. Rows classified under an older version are re-queued rather than trusted,
 * because a stored answer computed by different rules is a different answer.
 */
export const CLINICAL_CLASSIFIER_VERSION = "2026-12-20.1";

export type ClinicalClass = "medicine" | "not_medicine" | "unclassified";

/** Which rule decided the row. Reported per row so a wrong answer can be traced to one rule. */
export type ClinicalRule =
  | "ingredient_named"
  | "ingredient_list_unresolved"
  | "ingredient_list_on_consumer_product"
  | "ingredient_placeholder"
  | "ingredient_absent"
  | "consumer_category"
  | "consumer_name"
  | "clinical_category"
  | "medicine_name"
  | "no_evidence";

export type ClinicalClassification = {
  clinical_class: ClinicalClass;
  /** May enter a clinical path. True only for a medicine with a resolvable active ingredient. */
  clinical_eligible: boolean;
  rule: ClinicalRule;
  /** The ingredient keys the interaction checker would use. Empty when nothing resolves. */
  ingredient_keys: string[];
  /** How many substances the ingredient field names, before resolution. 0 when blank/placeholder. */
  ingredient_count: number;
  reasons: string[];
};

/** Ingredient strings that look like a substance but name no substance. */
const INGREDIENT_PLACEHOLDER_EXTRA = [
  /^sun\s*protection\s*formula$/i,
  /^whitening\s*formula$/i,
  /^(hypo-?allergenic\s+|lactose\s+free\s+|extra\s+care\s+|nutritive\s+|anti-?regurgitation\s+|premature\s+)?milk\s+formula(\s*\(.*\))?(\s*stage\s*\d)?$/i,
  /^(massage\s*cream|mouth\s*wash|vaginal\s*doushe?|liver\s*support)\s*formula$/i,
  /^(a\s+group\s+of\s+|natural\s+|botanical\s+)?(active\s+)?ingredients?$/i,
  /^natural\s+ingredients$/i,
  /^other\s+ingredients$/i,
];

export function isPlaceholderIngredient(value: unknown): boolean {
  if (isPlaceholderValue(value)) return true;
  const s = String(value ?? "").trim();
  return INGREDIENT_PLACEHOLDER_EXTRA.some((re) => re.test(s));
}

/**
 * Consumer-product vocabulary. These words name a shelf, not a medicine, and they override an
 * ingredient list. Kept narrow on purpose: "cream", "gel", "lotion" and "spray" are dosage forms and
 * stay out of this list, because Diclac Gel and Fucidin Cream are medicines.
 */
const CONSUMER_NAME = [
  // Perfumery, including the abbreviations the shelf uses: "C.D FAHRENHEIT EDT", "OLD SPICE A/SH".
  /\b(e\.?d\.?t\.?|e\.?d\.?p\.?|e\.?d\.?c\.?|a\/sh|body\s*spray|deo\s*spray|deod|fragrance\s*candle|air\s*freshener)\b/i,
  // Devices and orthopaedic supports: not medicines, and they must never reach a clinical path.
  /\b(ankle|knee|wrist|elbow|lumbar|cervical|hernia|arch|thigh|neck)\s+(support|brace|belt|wrap|collar|sleeve|stocking)/i,
  /\b(orthop(a)?edic|surgical\s*(collar|stocking|mask)|elastic\s*stocking|compression\s*stocking|splint|crutch|catheter|cannula|condom|glucometer|test\s*strip|lancet|nebuliz|nebulis|epilator|trimmer|hair\s*dryer|facial\s*sauna|massager|heating\s*pad|ice\s*pack|hot\s*water\s*bottle|toilet\s*seat)\b/i,
  // Baby feeding and teething.
  /\b(feeding\s*bottle|nurser|soother|pacifier|teether|teat|tetina|bib|non\s*spill\s*cup|food\s*feeder|sterili[sz]er)\b/i,
  // Hair removal, colour and styling.
  /\b(hair\s*remov\w*|depilat\w*|wax\s*strip|hair\s*color|hair\s*colour|hair\s*dye|henna|bleach\s*cream|shamp\b)\b/i,
  // Make-up the earlier list missed.
  /\b(blusher|blush|lip\s*stick|lip\s*pencil|lip\s*contour|kohl|eye\s*pencil|eye\s*liner|eyeliner|powder\s*eclat|compact\s*powder|makeup\s*remover|nail\s*remover|cotton\s*pads?|loofah|bath\s*sponge)\b/i,
  /\b(shampoo|conditioner|co-?wash)\b/i,
  /\b(soap|body\s*wash|face\s*wash|hand\s*wash|shower\s*gel|cleanser|toner|face\s*scrub|peeling)\b/i,
  /\b(sun\s*screen|sunblock|sun\s*block|spf\s*\d+|tanning|self[- ]tan)\b/i,
  /\b(deodorant|antiperspirant|roll[- ]?on)\b/i,
  /\b(perfume|parfum|cologne|eau\s*de\s*(toilette|parfum|cologne)|aftershave|body\s*mist)\b/i,
  /\b(tooth\s*paste|toothpaste|mouth\s*wash|mouthwash|dental\s*floss|toothbrush)\b/i,
  /\b(lipstick|lip\s*gloss|mascara|eyeliner|eye\s*shadow|foundation|concealer|blush|nail\s*polish|nail\s*varnish|makeup|make-up)\b/i,
  /\b(hair\s*oil|hair\s*serum|hair\s*mask|hair\s*tonic|hair\s*spray|hair\s*color|hair\s*dye|hair\s*gel)\b/i,
  /\b(moisturi[sz]\w*|body\s*lotion|hand\s*cream|hand\s*&\s*nail\s*cream|body\s*butter|bath\s*salt|bath\s*bomb|body\s*milk|beauty\s*lotion)\b/i,
  // Washes and rubs sold on the cosmetic shelf, named for what they wash.
  /\b(intimate\s*wash|feminine\s*wash|vaginal\s*wash|vaginal\s*douche?|hand\s*saniti[sz]er|saniti[sz]er|hand\s*rub)\b/i,
  /\b(wet\s*wipes|baby\s*wipes|diapers?|nappies|sanitary\s*(pads?|napkins?)|panty\s*liner|tampons?)\b/i,
  /\b(razor|shaving\s*(cream|foam|gel)|cotton\s*buds?|ear\s*buds?)\b/i,
  /\b(batter(y|ies)|thermometer|surgical\s*mask|face\s*mask|sanitizer|hand\s*sanitizer|disinfectant|detergent|washing\s*powder|tissue|toilet\s*paper|pacifier|teether|baby\s*bottle|feeding\s*bottle)\b/i,
  /\b(shoes?|slippers?|socks?|belt|wallet|watch|toy|sunglasses?|reading\s*glasses)\b/i,
  /(saboon|sabun|sapun|sabon)/i, // transliterated "soap" runs into the brand: MAZISABOON
  // Household chemicals. "RAID ... 60 MATS" is filed with the Arabic name "60 قرص", which reads as
  // "60 tablets" and would otherwise be taken for a dosage form.
  /\b(mosquito|repellent|insecticide|pesticide|mothball|rodenticide|disinfect(ant)?\s*(spray|fluid)|bleach)\b/i,
  /(طارد\s*(للناموس|حشرات)|مبيد|ناموس)/i,
  // Arabic consumer words. Deliberately without "كلور" (chlorine), "معقم", "مطهر" and "منظف":
  // "كلور" sits inside "كلورايد" (chloride) and the other three describe real antiseptic medicines,
  // so they barred sodium chloride I.V. fluids and antiseptic solutions in the first version.
  /(شامبو|بلسم|صابون|غسول|مزيل\s*عرق|عطر|برفان|معجون\s*أسنان|معجون\s*اسنان|غسول\s*فم|أحمر\s*شفاه|ماسكارا|طلاء\s*أظافر|زيت\s*شعر|سيرم\s*شعر|ماسك\s*شعر|حفاضات|مناديل|فوط\s*صحية|شفرة\s*حلاقة|بطاريات|ترمومتر|ضمادة|شاش|مبيض|تواليت|كريم\s*أساس)/i,
];

/**
 * Categories that name a consumer shelf. Matched on the start of the category so that
 * "SKIN CARE.MOISTURIZING" is caught, while "SKIN CARE" as a drug class would not exist anyway.
 */
const CONSUMER_CATEGORY = [
  /^skin\s*care/i,
  /^hair\s*care/i,
  /^hair\s*(serum|oil|mask|tonic)/i,
  /^sun\s*(block|screen)/i,
  /^sunscreen/i,
  /^massage/i,
  /^oral\s*care/i,
  /^dental\s*care/i,
  /^vaginal\s*care/i,
  /^fragrance/i,
  /^perfume/i,
  /^deodorant/i,
  /^shampoo/i,
  /^soap/i,
  /^cosmetic/i,
  /^personal\s*care/i,
  /^baby\s*care/i,
  /^body\s*care/i,
  /^foot\s*care/i,
  /^nail\s*care/i,
  /^make-?up/i,
  /^hygiene/i,
  /^food/i,
  /^household/i,
  /^fmcg/i,
  /^diaper/i,
  /^shaving/i,
  /^bath/i,
  /whitening/i,
  /lightening/i,
  /^milk\s*products/i,
  /^infant/i,
  /^baby\s*(milk|food|formula)/i,
];

/**
 * Categories that name a drug class. A dot means a therapeutic tree path
 * ("ANTIBIOTIC.QUINOLONE", "PEPTIC ULCER.PROTON PUMP INHIBITOR"), which is clinical by construction.
 * "GENERAL MEDICINE" is the junk bucket the importers used for 14,422 rows and is not evidence.
 */
const CLINICAL_CATEGORY_KEYWORDS = [
  /antibiotic/i, /anti-?bacterial/i, /anti-?fungal/i, /anti-?viral/i, /anti-?parasitic/i,
  /anti-?hypertensive/i, /anti-?diabetic/i, /anti-?coagulant/i, /anti-?platelet/i,
  /anti-?depressant/i, /anti-?psychotic/i, /anti-?epileptic/i, /anti-?convulsant/i,
  /anti-?histamine/i, /anti-?emetic/i, /anti-?inflammatory/i, /anti-?neoplastic/i, /anti-?rheumatic/i,
  /nsaid/i, /analgesic/i, /anaesthetic|anesthetic/i, /corticosteroid|glucocorticoid/i,
  /statin|antihyperlipidemic/i, /proton\s*pump|peptic\s*ulcer/i, /diuretic/i,
  /bronchodilator|anti-?asthmatic/i, /insulin|antidiabetic/i, /hormone|thyroid/i,
  /cardiovascular|anti-?anginal|beta\s*blocker|calcium\s*channel/i, /psychiatric|neurologic/i,
  /musculoskeletal|muscle\s*relaxant/i, /respiratory|cough\s*product|cold\s*product/i,
  /vitamin|mineral|supplement|multivitamin/i, /electrolyte|sterile\s*solution/i,
  /prescription|otc\s*medicine|otc\b/i, /ophthalmic|otic|rectal|vaginal/i,
  /dermatolog|anti-?acne|antifungal/i, /immunolog|vaccine|biological/i,
  // Arabic drug classes and shelves.
  /فيتامين/, /مضاد\s*(حيوي|فطر|فيروس|هيستامين|التهاب|تجلط|اكتئاب|ذهان|صرع)/, /مسكن/, /خافض/,
  /هرمون/, /أنسولين|انسولين/, /ضغط/, /سكر/, /قلب/, /أعصاب|اعصاب/, /نفسي/, /معدة|أمعاء|امعاء/,
  /كحة|برد/, /حديد/, /كالسيوم/, /زنك/, /مغنسيوم/, /محلول/, /حقن/, /مكمل/, /روماتيزم/,
];

const CLINICAL_CATEGORY_DOT = /\./;

/** A dosage form that only a medicine has. Used to read a name when the fields say nothing. */
const MEDICINE_FORM_WORD = [
  /\b(tablets?|tabs?|tab|f\.?c\.?\s*tabs?|capsules?|caps?|softgels?|soft\s*gels?|gel\s*caps?|gummies|gummy|chewables?|chew\.?\s*tabs?|orodispersible|granules?|ampoules?|amps?|vials?|injections?|inj\.?|infusion|suppositor(y|ies)|supp\.?|sachets?|pessar(y|ies)|ovules?|eye\s*drops?|ear\s*drops?|nasal\s*drops?)\b/i,
  /(أقراص|اقراص|قرص|كبسولات|كبسولة|امبول|أمبول|فيال|حقن|لبوس|تحاميل|أكياس|اكياس|لبوس|تحاميل|قطرة|قطرات)/i,
];

function categoryBlob(row: ClinicalRowInput): string {
  return [row.category, row.drug_class].map((v) => String(v ?? "").trim()).filter(Boolean).join(" ");
}

function nameBlob(row: ClinicalRowInput): string {
  return [row.name_en, row.name_ar].map((v) => String(v ?? "").trim()).filter(Boolean).join(" ");
}

export type ClinicalRowInput = {
  name_en?: string | null;
  name_ar?: string | null;
  scientific_name?: string | null;
  category?: string | null;
  drug_class?: string | null;
  route?: string | null;
  dosage_form?: string | null;
};

/** How many substances the ingredient field names. 0 for blank or placeholder. */
export function ingredientPartCount(scientificName: unknown): number {
  if (isPlaceholderIngredient(scientificName)) return 0;
  return String(scientificName ?? "")
    .split(/\s*(?:\+|\/|,|&|\band\b)\s*/i)
    .map((p) => p.trim())
    .filter(Boolean).length;
}

/**
 * Beyond this many named substances the field is an ingredient list, not an active ingredient:
 * the catalogue's consumer products list 5 to 30 ingredients there. A medicine with more than four
 * actives does not exist in this catalogue, and if one did it should be resolved by a person before
 * it is matched against interaction rules.
 */
export const MAX_RESOLVABLE_INGREDIENTS = 4;

export function classifyClinical(row: ClinicalRowInput): ClinicalClassification {
  const reasons: string[] = [];
  const name = nameBlob(row);
  const category = categoryBlob(row);
  const ingredient = row.scientific_name;

  const placeholderIngredient = isPlaceholderIngredient(ingredient);
  const blankIngredient = String(ingredient ?? "").trim() === "";
  const ingredientCount = ingredientPartCount(ingredient);
  const keys = placeholderIngredient ? [] : ingredientKeysFromScientificName(ingredient);
  const hasResolvableIngredient = keys.length > 0;

  const consumerByName = CONSUMER_NAME.some((re) => re.test(name));
  const consumerByCategory = CONSUMER_CATEGORY.some((re) => re.test(category));
  const clinicalCategory = CLINICAL_CATEGORY_DOT.test(category) || CLINICAL_CATEGORY_KEYWORDS.some((re) => re.test(category));

  const build = (
    clinical_class: ClinicalClass,
    rule: ClinicalRule,
    clinical_eligible: boolean,
  ): ClinicalClassification => ({
    clinical_class,
    clinical_eligible,
    rule,
    ingredient_keys: keys,
    ingredient_count: ingredientCount,
    reasons,
  });

  // 1. Ingredient first, when it resolves to something the interaction checker can use.
  if (hasResolvableIngredient) {
    if (consumerByName || consumerByCategory) {
      reasons.push("ingredient field holds a consumer ingredient list, not an active ingredient");
      reasons.push(consumerByName ? "consumer product named in the product name" : "consumer shelf named in the category");
      return build("not_medicine", "ingredient_list_on_consumer_product", false);
    }
    if (ingredientCount > MAX_RESOLVABLE_INGREDIENTS) {
      reasons.push(`ingredient field names ${ingredientCount} substances, more than the ${MAX_RESOLVABLE_INGREDIENTS} a single active ingredient set can hold`);
      return build("medicine", "ingredient_list_unresolved", false);
    }
    reasons.push("real named active ingredient");
    return build("medicine", "ingredient_named", true);
  }

  // 2. No usable ingredient. A consumer shelf, by name or by category, is not a medicine.
  if (consumerByCategory) {
    reasons.push("category names a consumer shelf");
    return build("not_medicine", "consumer_category", false);
  }
  if (consumerByName) {
    reasons.push("name names a consumer product");
    return build("not_medicine", "consumer_name", false);
  }

  // 3. Category evidence: a therapeutic tree path or a drug-class word.
  if (clinicalCategory) {
    reasons.push("category names a drug class or a clinical shelf");
    return build("medicine", "clinical_category", false);
  }

  // 4. Name evidence: a dose plus a form only a medicine carries.
  if (MEDICINE_FORM_WORD.some((re) => re.test(name))) {
    reasons.push(
      parseStrength(name).value !== null
        ? "name carries a strength and a medicine-only dosage form"
        : "name carries a medicine-only dosage form",
    );
    return build("medicine", "medicine_name", false);
  }

  // 5. An explicit placeholder with nothing else to go on is not a medicine.
  if (!blankIngredient && placeholderIngredient) {
    reasons.push(`ingredient is a placeholder (${String(ingredient).trim()})`);
    return build("not_medicine", "ingredient_placeholder", false);
  }
  if (blankIngredient && category) {
    reasons.push("no ingredient and no usable category");
    return build("unclassified", "no_evidence", false);
  }

  reasons.push("nothing in the row says medicine");
  return build("unclassified", "no_evidence", false);
}

/** The one question every clinical surface should ask. */
export function isClinicallyEligible(row: ClinicalRowInput): boolean {
  return classifyClinical(row).clinical_eligible;
}
