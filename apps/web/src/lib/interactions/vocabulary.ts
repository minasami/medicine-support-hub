/**
 * Controlled vocabulary for non-medicine subjects (foods, alcohol, supplements,
 * conditions, lab tests) and drug-class phrases used in official labels.
 *
 * `patterns` are case-insensitive regular-expression sources used ONLY by the
 * ingestion script to find mentions in official label text; they are not
 * clinical claims. A record exists only when an official source names the pair.
 */
import type { SubjectType } from "./types.ts";

export interface VocabEntry {
  type: Exclude<SubjectType, "medicine_ingredient">;
  key: string;
  en: string;
  ar: string;
  patterns: string[];
  /** Label sections searched for this entry (ingestion). */
  sections?: string[];
}

const DDI_SECTIONS = ["contraindications", "boxed_warning", "drug_interactions", "warnings_and_cautions", "warnings", "precautions"];
const COND_SECTIONS = ["contraindications", "boxed_warning", "warnings_and_cautions", "warnings", "precautions", "pregnancy", "lactation", "nursing_mothers", "pregnancy_or_breast_feeding"];

export const NON_DRUG_VOCAB: readonly VocabEntry[] = [
  // Alcohol
  { type: "alcohol", key: "alcohol", en: "Alcohol", ar: "الكحول", sections: DDI_SECTIONS,
    patterns: ["(?<!benzyl |cetyl |stearyl |cetostearyl |polyvinyl |isopropyl |phenylethyl |lanolin |oleyl )\\balcohol(?:ic beverages?)?\\b(?! (?:dehydrogenase|swab|pad))", "\\bethanol\\b"] },
  // Foods
  { type: "food", key: "grapefruit", en: "Grapefruit / grapefruit juice", ar: "الجريب فروت وعصيره", sections: DDI_SECTIONS,
    patterns: ["\\bgrapefruit(?: juice)?\\b"] },
  { type: "food", key: "tyramine_rich_foods", en: "Tyramine-rich foods (aged cheese, cured meats)", ar: "أطعمة غنية بالتيرامين (الجبن المعتق واللحوم المصنعة)", sections: DDI_SECTIONS,
    patterns: ["\\btyramine\\b"] },
  { type: "food", key: "dairy", en: "Milk and dairy products", ar: "الحليب ومنتجات الألبان", sections: DDI_SECTIONS,
    patterns: ["\\bdairy products?\\b", "(?<!human )(?<!breast )(?<!mother\'s )\\bmilk\\b(?! of magnesia| thistle| thistle)", "\\bcalcium-fortified juices?\\b"] },
  { type: "food", key: "vitamin_k_rich_foods", en: "Vitamin K-rich foods (leafy greens)", ar: "أطعمة غنية بفيتامين ك (الخضروات الورقية)", sections: DDI_SECTIONS,
    patterns: ["\\bvitamin k[- ]rich\\b", "\\bfoods? (?:rich in|high in|containing) vitamin k\\b", "\\bgreen leafy vegetables?\\b"] },
  { type: "food", key: "potassium_salt_substitutes", en: "Potassium salt substitutes", ar: "بدائل الملح المحتوية على البوتاسيوم", sections: DDI_SECTIONS,
    patterns: ["\\bsalt substitutes?\\b"] },
  { type: "food", key: "licorice", en: "Licorice", ar: "العرقسوس", sections: DDI_SECTIONS,
    patterns: ["\\bliquorice\\b", "\\blicorice\\b"] },
  { type: "food_ingredient", key: "caffeine", en: "Caffeine (coffee, tea, energy drinks)", ar: "الكافيين (القهوة والشاي ومشروبات الطاقة)", sections: DDI_SECTIONS,
    patterns: ["\\bcaffeine\\b", "\\bcoffee\\b"] },
  // Supplements / herbs
  { type: "supplement", key: "st_johns_wort", en: "St John's wort", ar: "نبتة سانت جون (العرن المثقوب)", sections: DDI_SECTIONS,
    patterns: ["\\bst\\.? john'?s[- ]wort\\b", "\\bhypericum\\b"] },
  { type: "supplement", key: "potassium_supplements", en: "Potassium supplements", ar: "مكملات البوتاسيوم", sections: DDI_SECTIONS,
    patterns: ["\\bpotassium supplements?\\b", "\\bpotassium-containing\\b", "\\bpotassium supplementation\\b"] },
  { type: "supplement", key: "calcium_supplements", en: "Calcium supplements", ar: "مكملات الكالسيوم", sections: DDI_SECTIONS,
    patterns: ["\\bcalcium supplements?\\b", "\\bcalcium-containing\\b"] },
  { type: "supplement", key: "iron_supplements", en: "Iron supplements", ar: "مكملات الحديد", sections: DDI_SECTIONS,
    patterns: ["\\biron supplements?\\b", "\\biron-containing\\b", "\\bferrous (?:sulfate|sulphate|fumarate|gluconate)\\b"] },
  { type: "supplement", key: "magnesium_supplements", en: "Magnesium supplements", ar: "مكملات الماغنسيوم", sections: DDI_SECTIONS,
    patterns: ["\\bmagnesium supplements?\\b", "\\bmagnesium-containing\\b"] },
  { type: "supplement", key: "zinc_supplements", en: "Zinc supplements", ar: "مكملات الزنك", sections: DDI_SECTIONS,
    patterns: ["\\bzinc supplements?\\b", "\\bzinc-containing\\b"] },
  { type: "supplement", key: "multivitamins_with_minerals", en: "Multivitamins with minerals", ar: "الفيتامينات المتعددة بالمعادن", sections: DDI_SECTIONS,
    patterns: ["\\bmultivitamins?(?: with minerals)?\\b", "\\bmultivalent cations?\\b", "\\bpolyvalent cations?\\b"] },
  { type: "supplement", key: "ginkgo", en: "Ginkgo biloba", ar: "الجنكة (جنكو بيلوبا)", sections: DDI_SECTIONS,
    patterns: ["\\bginkgo\\b"] },
  { type: "supplement", key: "ginseng", en: "Ginseng", ar: "الجينسنغ", sections: DDI_SECTIONS,
    patterns: ["\\bginseng\\b"] },
  { type: "supplement", key: "garlic", en: "Garlic supplements", ar: "مكملات الثوم", sections: DDI_SECTIONS,
    patterns: ["\\bgarlic\\b"] },
  { type: "supplement", key: "fish_oil", en: "Fish oil / omega-3", ar: "زيت السمك / أوميغا 3", sections: DDI_SECTIONS,
    patterns: ["\\bfish oil\\b", "\\bomega-3\\b"] },
  { type: "supplement", key: "vitamin_k", en: "Vitamin K supplements", ar: "مكملات فيتامين ك", sections: DDI_SECTIONS,
    patterns: ["\\bvitamin k\\b(?![- ]rich|1 antagonist| antagonist| epoxide)"] },
  { type: "supplement", key: "vitamin_e", en: "Vitamin E supplements", ar: "مكملات فيتامين هـ", sections: DDI_SECTIONS,
    patterns: ["\\bvitamin e\\b"] },
  // Conditions (incl. pregnancy / lactation)
  { type: "condition", key: "pregnancy", en: "Pregnancy", ar: "الحمل", sections: COND_SECTIONS,
    patterns: ["\\bpregnan(?:cy|t)\\b", "\\bembryo-?fetal toxicity\\b", "\\bfetal (?:harm|toxicity)\\b"] },
  { type: "condition", key: "breastfeeding", en: "Breastfeeding", ar: "الرضاعة الطبيعية", sections: COND_SECTIONS,
    patterns: ["\\bbreast-?feeding\\b", "\\blactation\\b", "\\bnursing (?:mothers?|women|infants?)\\b"] },
  { type: "condition", key: "hepatic_impairment", en: "Liver disease / hepatic impairment", ar: "أمراض الكبد / قصور الكبد", sections: COND_SECTIONS,
    patterns: ["\\bhepatic (?:impairment|disease|insufficiency)\\b", "\\bliver (?:disease|impairment)\\b", "\\bcirrhosis\\b"] },
  { type: "condition", key: "renal_impairment", en: "Kidney disease / renal impairment", ar: "أمراض الكلى / قصور الكلى", sections: COND_SECTIONS,
    patterns: ["\\brenal (?:impairment|disease|failure|insufficiency)\\b", "\\bkidney (?:disease|failure|impairment)\\b"] },
  { type: "condition", key: "heart_failure", en: "Heart failure", ar: "قصور القلب", sections: COND_SECTIONS,
    patterns: ["\\bheart failure\\b", "\\bcardiac failure\\b"] },
  { type: "condition", key: "qt_prolongation", en: "Long QT / QT prolongation", ar: "إطالة فترة QT", sections: COND_SECTIONS,
    patterns: ["\\bqt (?:interval )?prolongation\\b", "\\blong qt\\b", "\\bprolonged qt\\b"] },
  { type: "condition", key: "asthma", en: "Asthma", ar: "الربو", sections: COND_SECTIONS,
    patterns: ["\\basthma\\b"] },
  { type: "condition", key: "peptic_ulcer_gi_bleeding", en: "Stomach ulcer / GI bleeding", ar: "قرحة المعدة / نزيف الجهاز الهضمي", sections: COND_SECTIONS,
    patterns: ["\\bpeptic ulcer\\b", "\\bgastrointestinal (?:bleeding|ulceration|perforation)\\b", "\\bgi bleeding\\b"] },
  { type: "condition", key: "glaucoma", en: "Glaucoma", ar: "الجلوكوما (المياه الزرقاء)", sections: COND_SECTIONS,
    patterns: ["\\bglaucoma\\b"] },
  { type: "condition", key: "myasthenia_gravis", en: "Myasthenia gravis", ar: "الوهن العضلي الوبيل", sections: COND_SECTIONS,
    patterns: ["\\bmyasthenia gravis\\b"] },
  { type: "condition", key: "glucose_phosphate_dehydrogenase_deficiency", en: "G6PD deficiency (favism)", ar: "نقص إنزيم G6PD (الأنيميا الفولية)", sections: COND_SECTIONS,
    patterns: ["\\bg6pd\\b", "\\bglucose-6-phosphate dehydrogenase\\b"] },
  { type: "condition", key: "seizure_disorder", en: "Epilepsy / seizures", ar: "الصرع / التشنجات", sections: COND_SECTIONS,
    patterns: ["\\bseizure disorders?\\b", "\\bepilepsy\\b", "\\bhistory of seizures\\b"] },
  { type: "condition", key: "diabetes", en: "Diabetes", ar: "السكري", sections: COND_SECTIONS,
    patterns: ["\\bdiabetes\\b", "\\bdiabetic patients\\b"] },
  // Lab tests
  { type: "lab_test", key: "lab_test_interference", en: "Planned lab / urine test", ar: "تحليل معملي أو بول قادم", sections: ["drug_and_or_laboratory_test_interactions"],
    patterns: [] },
];

/**
 * Drug-class phrases used in official labels -> ATC code prefixes (WHO ATC classes,
 * resolved for each ingredient via RxNav RxClass during ingestion).
 * Class matches are flagged `match_type: "class"` and always need pharmacist review.
 */
export const DRUG_CLASS_PHRASES: readonly { key: string; patterns: string[]; atc: string[] }[] = [
  { key: "nsaids", patterns: ["\\bnsaids?\\b", "\\bnon-?steroidal anti-?inflammatory drugs?\\b"], atc: ["M01A"] },
  { key: "anticoagulants", patterns: ["\\banticoagulants?\\b"], atc: ["B01AA", "B01AE", "B01AF", "B01AB"] },
  { key: "antiplatelets", patterns: ["\\bantiplatelet (?:agents?|drugs?)\\b", "\\bplatelet inhibitors?\\b"], atc: ["B01AC"] },
  { key: "ssris", patterns: ["\\bssris?\\b", "\\bselective serotonin reuptake inhibitors?\\b"], atc: ["N06AB"] },
  { key: "snris", patterns: ["\\bsnris?\\b", "\\bserotonin and norepinephrine reuptake inhibitors?\\b"], atc: ["N06AX16", "N06AX21", "N06AX23"] },
  { key: "maois", patterns: ["\\bmaois?\\b", "\\bmonoamine oxidase inhibitors?\\b"], atc: ["N06AF", "N06AG", "N04BD"] },
  { key: "tricyclic_antidepressants", patterns: ["\\btricyclic antidepressants?\\b"], atc: ["N06AA"] },
  { key: "opioids", patterns: ["\\bopioids?\\b(?! antagonists?)", "\\bopiates?\\b"], atc: ["N02A", "R05DA"] },
  { key: "benzodiazepines", patterns: ["\\bbenzodiazepines?\\b"], atc: ["N05BA", "N05CD"] },
  { key: "ace_inhibitors", patterns: ["\\bace inhibitors?\\b", "\\bangiotensin[- ]converting enzyme inhibitors?\\b"], atc: ["C09A", "C09B"] },
  { key: "arbs", patterns: ["\\barbs?\\b", "\\bangiotensin (?:ii )?receptor (?:blockers?|antagonists?)\\b"], atc: ["C09C", "C09D"] },
  { key: "potassium_sparing_diuretics", patterns: ["\\bpotassium[- ]sparing diuretics?\\b"], atc: ["C03D", "C03E"] },
  { key: "thiazide_diuretics", patterns: ["\\bthiazide(?:s| diuretics?)\\b"], atc: ["C03A"] },
  { key: "loop_diuretics", patterns: ["\\bloop diuretics?\\b"], atc: ["C03C"] },
  { key: "corticosteroids", patterns: ["\\b(?:systemic )?corticosteroids?\\b"], atc: ["H02AB"] },
  { key: "macrolides", patterns: ["\\bmacrolides?(?: antibiotics?)?\\b"], atc: ["J01FA"] },
  { key: "fluoroquinolones", patterns: ["\\bfluoroquinolones?\\b", "\\bquinolones?\\b"], atc: ["J01MA"] },
  { key: "azole_antifungals", patterns: ["\\bazole antifungals?\\b"], atc: ["J02AC", "J02AB"] },
  { key: "statins", patterns: ["\\bstatins?\\b", "\\bhmg-?coa reductase inhibitors?\\b"], atc: ["C10AA", "C10BA", "C10BX"] },
  { key: "beta_blockers", patterns: ["\\bbeta[- ]?(?:adrenergic )?blockers?\\b", "\\bbeta[- ]?blocking agents?\\b"], atc: ["C07"] },
  { key: "calcium_channel_blockers", patterns: ["\\bcalcium channel blockers?\\b"], atc: ["C08"] },
  { key: "antacids", patterns: ["\\bantacids?\\b"], atc: ["A02A"] },
  { key: "proton_pump_inhibitors", patterns: ["\\bproton pump inhibitors?\\b", "\\bppis?\\b"], atc: ["A02BC"] },
  { key: "sulfonylureas", patterns: ["\\bsulfonylureas?\\b"], atc: ["A10BB"] },
  { key: "insulin", patterns: ["\\binsulins?\\b(?! resistance| sensitivity| secretagogues?)"], atc: ["A10A"] },
  { key: "triptans", patterns: ["\\btriptans?\\b", "\\b5-?ht1 agonists?\\b"], atc: ["N02CC"] },
  { key: "antipsychotics", patterns: ["\\bantipsychotics?(?: drugs?| agents?)?\\b"], atc: ["N05AA", "N05AB", "N05AC", "N05AD", "N05AE", "N05AF", "N05AH", "N05AL", "N05AX"] },
  { key: "pde5_inhibitors", patterns: ["\\bpde-?5 inhibitors?\\b", "\\bphosphodiesterase(?: type)? 5 inhibitors?\\b"], atc: ["G04BE"] },
  { key: "nitrates", patterns: ["\\bnitrates?\\b", "\\bnitric oxide donors?\\b"], atc: ["C01DA"] },
  { key: "hormonal_contraceptives", patterns: ["\\b(?:oral|hormonal) contraceptives?\\b"], atc: ["G03AA", "G03AB", "G03AC"] },
];

export function vocabEntry(type: string, key: string): VocabEntry | undefined {
  return NON_DRUG_VOCAB.find((v) => v.type === type && v.key === key);
}
