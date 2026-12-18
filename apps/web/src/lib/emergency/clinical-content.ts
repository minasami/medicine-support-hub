/**
 * The clinical text itself: the five first-aid sections and the poisoning do / do-not list.
 *
 * This module is aliased away at build time unless the review gate is open (see vite.config.ts):
 * an unsigned production build resolves `./clinical-content.ts` to `clinical-stub.ts`, so the
 * unreviewed wording never reaches a shipped chunk. Nothing in the app imports this file
 * directly except `content.ts`.
 *
 * Wording rules (enforced by content-guard.test.ts):
 *  - signs, never diagnoses: "إذا رأيت هذه العلامات، اتصل بـ123" and never "هذا تشنج";
 *  - no dose for a person, no mg/kg, no tablet counts;
 *  - no wait-and-see, no monitoring window, no home remedies, no induced vomiting;
 *  - the words safe / harmless / no risk never appear.
 */
import type { ProtocolSection } from "./types.ts";

/** Shown on the poisoning screen itself, next to the lookup. */
export const POISONING_NOTES = {
  doNotAr: [
    "لا تجعله يتقيأ، ولا تحاول إحداث قيء بأي طريقة.",
    "لا تعطه حليبًا أو ماءً أو طعامًا.",
    "لا تعطه دواءً آخر لتخفيف الأثر.",
    "لا تنتظر ظهور الأعراض.",
  ],
  doNotEn: [
    "Do not make them vomit, and do not try to cause vomiting in any way.",
    "Do not give milk, water or food.",
    "Do not give another medicine to counter the effect.",
    "Do not wait for symptoms to appear.",
  ],
  doAr: [
    "اتصل بـ123 الآن إذا كان الشخص لا يستجيب أو لا يتنفس أو تشنج أو ابتلع كمية كبيرة.",
    "خذ علبة الدواء أو صورة لها معك إلى المستشفى.",
    "إذا كنت في الطريق بالفعل، اتصل بمركز السموم من السيارة.",
  ],
  doEn: [
    "Call 123 now if the person is unresponsive, not breathing, fitting, or swallowed a large amount.",
    "Take the medicine box, or a photo of it, with you to the hospital.",
    "If you are already on the way, call the poison centre from the car.",
  ],
} as const;

/**
 * The five skills a lay person actually needs, in plain text.
 * Deliberately not a first-aid library: five situations, one screen, no video.
 */
export const PROTOCOL_SECTIONS: ProtocolSection[] = [
  {
    id: "bleeding",
    titleAr: "نزيف شديد لا يتوقف",
    titleEn: "Heavy bleeding that will not stop",
    signsAr: [
      "دم يتدفق بغزارة أو يبلل الملابس بسرعة",
      "النزيف مستمر رغم الضغط عليه",
      "الشخص شاحب أو يشعر بدوار أو فقد الوعي",
    ],
    signsEn: [
      "Blood flowing heavily or soaking through clothing quickly",
      "Bleeding that continues despite pressure",
      "The person looks pale, feels faint, or has lost consciousness",
    ],
    stepsAr: [
      "اتصل بـ123 الآن، أو اطلب من شخص قريب منك أن يتصل وأنت تضغط على الجرح.",
      "اضغط على مكان النزيف بقطعة قماش نظيفة أو بيدك مباشرة، وبكل قوتك.",
      "استمر في الضغط بدون رفعه لتفقّد الجرح. إذا تسرّب الدم، ضع قطعة أخرى فوقها واستمر في الضغط.",
      "ارفع الجزء المصاب أعلى من مستوى القلب إن أمكن دون تحريكه.",
      "إذا كان النزيف في ذراع أو ساق ولا يتوقف بالضغط الشديد، استخدم رباطًا ضاغطًا إن كنت تعرف كيف تضعه، واذكر وقت وضعه للطبيب.",
      "ابقَ ضاغطًا حتى تصل المساعدة.",
    ],
    stepsEn: [
      "Call 123 now, or ask someone next to you to call while you press on the wound.",
      "Press on the bleeding point with a clean cloth or directly with your hand, as hard as you can.",
      "Keep pressing without lifting to check the wound. If blood soaks through, add another cloth on top and keep pressing.",
      "Raise the injured part above the level of the heart if you can do so without moving it.",
      "If the bleeding is in an arm or a leg and does not stop with hard pressure, use a tourniquet if you know how to place one, and tell the doctor what time you placed it.",
      "Keep pressing until help arrives.",
    ],
    dontsAr: ["لا ترفع الضغط لتتفقد الجرح.", "لا تعطه طعامًا أو شرابًا.", "لا تتركه وحده."],
    dontsEn: ["Do not lift the pressure to check the wound.", "Do not give food or drink.", "Do not leave them alone."],
    callNowAr: "اتصل بـ123 الآن ولا تنتظر.",
    callNowEn: "Call 123 now. Do not wait.",
  },
  {
    id: "choking",
    titleAr: "شيء عالق في الحلق ولا يستطيع الكلام أو التنفس",
    titleEn: "Something stuck in the throat: cannot speak or breathe",
    signsAr: [
      "يمسك رقبته بيديه",
      "لا يستطيع الكلام أو الكحة أو التنفس",
      "شفاهه أو وجهه يتحول إلى الأزرق",
    ],
    signsEn: [
      "Clutching the throat with both hands",
      "Unable to speak, cough or breathe",
      "Lips or face turning blue",
    ],
    stepsAr: [
      "اتصل بـ123 الآن إن كان لا يستطيع التنفس.",
      "إذا كان يستطيع الكحة بقوة والكلام، شجّعه على السعال وابقَ بجانبه.",
      "إذا لم يستطع الكلام أو السعال: قف خلفه وأمِل جسمه للأمام، واضرب ظهره بين الكتفين خمس ضربات بأسفل كفك.",
      "إذا لم يخرج الجسم العالق: ضع قبضة يدك فوق سرّته بقليل، وأمسكها بيدك الأخرى، واضغط بقوة إلى الداخل وإلى الأعلى خمس ضغطات.",
      "كرّر: خمس ضربات على الظهر ثم خمس ضغطات، حتى يخرج الجسم أو يفقد الوعي.",
      "إذا كان حاملًا في الشهور الأخيرة أو جسمه كبيرًا: اضغط على منتصف الصدر بدلًا من البطن.",
      "إذا فقد الوعي: ابدأ الإنعاش القلبي الرئوي إن كنت تعرفه، واتصل بـ123.",
      "للرضّع أقل من سنة: خمس ضربات على الظهر ثم خمس ضغطات على الصدر بأصابعك، ولا تستخدم ضغطات البطن.",
    ],
    stepsEn: [
      "Call 123 now if they cannot breathe.",
      "If they can cough strongly and speak, encourage them to cough and stay with them.",
      "If they cannot speak or cough: stand behind them, lean them forward, and give five firm blows between the shoulder blades with the heel of your hand.",
      "If the object does not come out: make a fist just above the navel, hold it with your other hand, and give five firm thrusts inwards and upwards.",
      "Repeat: five back blows then five thrusts, until the object comes out or they lose consciousness.",
      "If they are in the last months of pregnancy or have a large body: thrust the middle of the chest instead of the abdomen.",
      "If they lose consciousness: start CPR if you know it, and call 123.",
      "For babies under one year: five back blows then five chest thrusts with your fingers, and never abdominal thrusts.",
    ],
    dontsAr: [
      "لا تدخل إصبعك في فمه لتلتقط الجسم إن لم تكن تراه بوضوح.",
      "لا تعطه ماءً ليشربه.",
    ],
    dontsEn: [
      "Do not put your finger in their mouth to reach the object if you cannot see it clearly.",
      "Do not give water to drink.",
    ],
    callNowAr: "اتصل بـ123 الآن إذا كان لا يستطيع التنفس.",
    callNowEn: "Call 123 now if they cannot breathe.",
  },
  {
    id: "unresponsive",
    titleAr: "شخص لا يستجيب ولا يرد على صوتك",
    titleEn: "Someone who does not respond to your voice",
    signsAr: [
      "لا يرد عندما تناديه أو تهز كتفه",
      "لا يفتح عينيه",
      "قد يتنفس بصعوبة أو لا يتنفس",
    ],
    signsEn: [
      "No answer when you call or shake their shoulder",
      "Eyes do not open",
      "Breathing may be difficult, or absent",
    ],
    stepsAr: [
      "اتصل بـ123 الآن، أو اطلب من شخص آخر أن يتصل.",
      "انظر إلى صدره لمدة لا تزيد على عشر ثوانٍ لتعرف هل يتنفس.",
      "إذا كان يتنفس: ضعه على جانبه بحيث يكون وجهه للأسفل قليلًا، وابقَ معه حتى تصل المساعدة.",
      "إذا لم يتنفس أو كان يتنفس بصعوبة شديدة: ابدأ الإنعاش القلبي الرئوي إن كنت تعرفه — اضغط بكل قوتك على منتصف صدره بمعدل مئة إلى مئة وعشرين ضغطة في الدقيقة.",
      "لا تضع أي شيء في فمه.",
    ],
    stepsEn: [
      "Call 123 now, or ask someone else to call.",
      "Look at the chest for no more than ten seconds to see whether they are breathing.",
      "If they are breathing: roll them onto their side with the face slightly down, and stay with them until help arrives.",
      "If they are not breathing, or breathing very poorly: start CPR if you know it — press hard on the middle of the chest at a rate of one hundred to one hundred and twenty compressions a minute.",
      "Do not put anything in their mouth.",
    ],
    dontsAr: [
      "لا تعطه ماءً أو طعامًا.",
      "لا تتركه وحده.",
      "لا تضع وسادة تحت رأسه إن كان يتنفس.",
    ],
    dontsEn: [
      "Do not give water or food.",
      "Do not leave them alone.",
      "Do not put a pillow under the head if they are breathing.",
    ],
    callNowAr: "اتصل بـ123 الآن.",
    callNowEn: "Call 123 now.",
  },
  {
    id: "seizure",
    titleAr: "تشنج: الجسم يتصلب أو يرتجف بعنف",
    titleEn: "A fit: the body stiffens or jerks violently",
    signsAr: [
      "فقدان الوعي مع ارتجاف أو تصلب في الجسم",
      "قد تخرج رغوة من فمه أو يعض لسانه",
      "قد يتبول لا إراديًا",
    ],
    signsEn: [
      "Loss of consciousness with jerking or stiffening",
      "Froth at the mouth, or biting the tongue",
      "Loss of bladder control",
    ],
    stepsAr: [
      "أبعد أي شيء صلب أو حاد عن جسمه، وضع شيئًا ناعمًا تحت رأسه.",
      "لا تقيد حركته ولا تحاول فتح فمه.",
      "احسب الوقت من بداية التشنج.",
      "بعد أن يتوقف: ضعه على جانبه، وابقَ معه حتى يستيقظ تمامًا.",
      "اتصل بـ123 الآن إذا استمر التشنج أكثر من خمس دقائق، أو تكرر، أو كان أول تشنج في حياته، أو حدث في الماء، أو أصاب نفسه، أو لم يستعد وعيه.",
    ],
    stepsEn: [
      "Move anything hard or sharp away from the body, and put something soft under the head.",
      "Do not hold them down and do not try to open the mouth.",
      "Time it from the start of the fit.",
      "Once it stops: roll them onto their side, and stay with them until they are fully awake.",
      "Call 123 now if the fit lasts more than five minutes, repeats, is their first ever, happens in water, they injure themselves, or they do not come round.",
    ],
    dontsAr: [
      "لا تضع أي شيء في فمه.",
      "لا تعطه ماءً أو دواءً أثناء التشنج أو بعده حتى يستيقظ تمامًا.",
      "لا تحاول تثبيته بالأرض.",
    ],
    dontsEn: [
      "Do not put anything in their mouth.",
      "Do not give water or medicine during the fit or after it until they are fully awake.",
      "Do not try to pin them to the ground.",
    ],
    callNowAr: "اتصل بـ123 الآن إذا كان التشنج الأول له أو استمر أكثر من خمس دقائق.",
    callNowEn: "Call 123 now if this is their first fit or it lasts more than five minutes.",
  },
  {
    id: "allergic_reaction",
    titleAr: "تورم في الوجه أو الشفتين أو الحلق مع صعوبة في التنفس",
    titleEn: "Swelling of the face, lips or throat with difficulty breathing",
    signsAr: [
      "تورم في الشفتين أو اللسان أو الوجه أو الحلق",
      "صعوبة في التنفس أو صوت صفير",
      "طفح جلدي منتشر مع دوخة أو إغماء",
      "قيء مع هذه العلامات",
    ],
    signsEn: [
      "Swelling of the lips, tongue, face or throat",
      "Difficulty breathing, or a whistling sound",
      "A spreading rash with dizziness or fainting",
      "Vomiting together with these signs",
    ],
    stepsAr: [
      "اتصل بـ123 الآن. هذه الحالة تتدهور بسرعة.",
      "ضع الشخص على ظهره وارفع ساقيه، إلا إذا كان يتنفس بصعوبة فيمكن أن يجلس منتصبًا.",
      "إذا كان معه حقنة أدرينالين موصوفة له ويعرف كيف يستخدمها، فساعده على استخدامها الآن.",
      "لا تجعله يقف أو يمشي.",
      "إذا توقف عن التنفس، ابدأ الإنعاش القلبي الرئوي إن كنت تعرفه.",
    ],
    stepsEn: [
      "Call 123 now. This gets worse quickly.",
      "Lay them on their back and raise the legs, unless breathing is difficult, in which case they can sit upright.",
      "If they carry a prescribed adrenaline injector and know how to use it, help them use it now.",
      "Do not let them stand or walk.",
      "If they stop breathing, start CPR if you know it.",
    ],
    dontsAr: [
      "لا تنتظر لترى إن كانت الأعراض ستتحسن.",
      "لا تعطه شيئًا بالفم إن كان يتنفس بصعوبة.",
      "لا تجعله يمشي أو يقف.",
    ],
    dontsEn: [
      "Do not wait to see whether the symptoms improve.",
      "Do not give anything by mouth if breathing is difficult.",
      "Do not let them walk or stand.",
    ],
    callNowAr: "اتصل بـ123 الآن.",
    callNowEn: "Call 123 now.",
  },
];
