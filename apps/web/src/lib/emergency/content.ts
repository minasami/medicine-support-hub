/**
 * Emergency screen copy.
 *
 * The screen is a directory of official sources: it carries no protocol text, no diagnosis, no
 * dose and no advice about anyone's case. What it does carry is the line that keeps it honest —
 * that this is general information, not advice about your case, and that an unresponsive, not
 * breathing or heavily bleeding person needs 123 now.
 */

/** Shown at the top of the screen, above everything else. */
export const EMERGENCY_DISCLAIMER = {
  ar: "هذه صفحة أرقام ومصادر رسمية، وليست نصيحة طبية عن حالتك. إذا كان الشخص لا يستجيب أو لا يتنفس أو ينزف بشدة، اتصل بـ123 الآن ولا تتأخر لقراءة الصفحة.",
  en: "This page lists official numbers and sources. It is not medical advice about your case. If the person is unresponsive, not breathing, or bleeding heavily, call 123 now and do not delay to read this page.",
} as const;

export const PAGE_COPY = {
  titleAr: "الطوارئ والتسمم",
  titleEn: "Emergency and poisoning",
  subtitleAr: "أرقام رسمية ومصادر موثوقة. كل رقم هنا مأخوذ من صفحة الجهة نفسها، ومعه تاريخ آخر تحقق.",
  subtitleEn: "Official numbers and sources. Every number here comes from the organisation's own page, with the date it was last checked.",
  hotlinesHeadingAr: "اتصل الآن",
  hotlinesHeadingEn: "Call now",
  ambulanceTopAr: "الإسعاف — في كل محافظات مصر",
  ambulanceTopEn: "Ambulance — in every governorate",
  governorateHeadingAr: "محافظتك",
  governorateHeadingEn: "Your governorate",
  governorateHintAr: "اختر محافظتك لعرض أقرب مركز سموم له رقم منشور، والأرقام التي ترد على المكالمات من أي محافظة.",
  governorateHintEn: "Pick your governorate to see the nearest poison centre whose number is published, and the numbers that answer calls from anywhere.",
  governoratePlaceholderAr: "اختر المحافظة",
  governoratePlaceholderEn: "Choose a governorate",
  governorateHereAr: "في محافظتك",
  governorateHereEn: "In your governorate",
  governorateNearestAr: "أقرب مراكز لها رقم منشور",
  governorateNearestEn: "Nearest centres with a published number",
  governorateNearbyAr: "الأقرب في محافظة أخرى",
  governorateNearbyEn: "Nearest in another governorate",
  governorateNationalAr: "أرقام ترد على المكالمات من أي محافظة",
  governorateNationalEn: "Numbers that answer calls from any governorate",
  governorateElsewhereAr: "أقرب مركز له رقم منشور يقع في محافظة أخرى. الإسعاف 123 يعمل في محافظتك.",
  governorateElsewhereEn: "The nearest centre with a published number is in another governorate. Ambulance 123 works in yours.",  governorateNoCentreAr: "لا نعرف في محافظتك مركز سموم ينشر رقمه على صفحة رسمية. الأرقام التالية ترد على المكالمات من أي محافظة.",
  governorateNoCentreEn: "We do not know of a poison centre in your governorate that publishes its number on an official page. The numbers below answer calls from any governorate.",
  governorateCentreNoNumberAr: "في محافظتك مركز سموم لا ينشر رقمًا على صفحته الرسمية:",
  governorateCentreNoNumberEn: "Your governorate has a poison centre that publishes no number on its official page:",
  noNumberHeadingAr: "مراكز لها صفحة رسمية بلا رقم منشور",
  noNumberHeadingEn: "Centres with an official page but no published number",
  noNumberNoteAr: "لا نضع رقمًا لمركز لا ينشره. اتصل بـ123.",
  noNumberNoteEn: "We do not print a number a centre does not publish. Call 123.",
  changeGovernorateAr: "تغيير المحافظة",
  changeGovernorateEn: "Change governorate",
  routerHeadingAr: "ما الذي حدث؟",
  routerHeadingEn: "What happened?",
  routerBreathingAr: "هل الشخص يتنفس؟",
  routerBreathingEn: "Is the person breathing?",
  routerBreathingYesAr: "يتنفس",
  routerBreathingYesEn: "Breathing",
  routerBreathingNoAr: "لا يتنفس",
  routerBreathingNoEn: "Not breathing",
  routerCallAr: "اتصل",
  routerCallEn: "Call",
  routerGuideAr: "الدليل الرسمي",
  routerGuideEn: "Official guide",
  routerChangeAr: "اختيار آخر",
  routerChangeEn: "Choose again",
  routerAllHeadingAr: "كل الأرقام والمصادر",
  routerAllHeadingEn: "All numbers and sources",
  egyptHeadingAr: "مادة رسمية بالعربية",
  egyptHeadingEn: "Official material in Arabic",
  internationalHeadingAr: "مراجع دولية",
  internationalHeadingEn: "International references",
  sourceLabelAr: "الرقم مأخوذ من صفحة الجهة:",
  sourceLabelEn: "Number read on the organisation's page:",
  openLabelAr: "افتح الصفحة",
  openLabelEn: "Open page",
  verifiedLabelAr: "آخر تحقق",
  verifiedLabelEn: "Checked",
  footerAr:
    "هذه الصفحة لا تعطي نصيحة طبية، ولا تحدد ما المشكلة، ولا تحسب أي كميات. إذا لم يرد أحد على رقم، اتصل بـ123. الروابط تفتح مواقع الجهات نفسها، ولسنا مسؤولين عن محتواها.",
  footerEn:
    "This page gives no medical advice, does not work out what is wrong, and does not calculate any amounts. If a number does not answer, call 123. The links open the organisations' own sites; their content is theirs.",
  emptyAr: "لا توجد مصادر متحقق منها الآن.",
  emptyEn: "No verified sources right now.",
} as const;
