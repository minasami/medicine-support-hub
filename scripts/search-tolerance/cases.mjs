/**
 * The 22 catalogue medicines from the 30 Dec voice test, with one realistic misspelling per
 * category: dec30 = the typed misspelling that test used (baseline comparability),
 * drop = a letter dropped, swap = two letters swapped, variant = أ/ا, ة/ه or ى/ي spelling,
 * phonetic = Egyptian sound spelling, latin = the English brand typed in Latin script.
 * null = that kind of misspelling is not natural for this brand.
 */
export const TARGETS = [
  { id: 1201,  ar: 'بانادول اكسترا', v: { dec30: 'بنادول اكسترا', drop: 'بانادول اكستر', swap: 'بانداول اكسترا', variant: 'بانادول إكسترا', phonetic: 'بانادول اكستره', latin: 'panadol extra' } },
  { id: 11841, ar: 'اوجمنتين', v: { dec30: 'اوجمنتين', drop: 'اوجمنتي', swap: 'اوجمنيتن', variant: 'أوجمنتين', phonetic: 'اوجمنتن', latin: 'augmentin' } },
  { id: 1006,  ar: 'كونجستال', v: { dec30: 'كونجستل', drop: 'كونجستا', swap: 'كونجستلا', variant: null, phonetic: 'كنجستال', latin: 'congestal' } },
  { id: 34259, ar: 'فولتارين', v: { dec30: 'فولترين', drop: 'فولتارن', swap: 'فولتراين', variant: null, phonetic: null, latin: 'voltaren' } },
  { id: 1004,  ar: 'كاتافلام', v: { dec30: 'كتافلام', drop: 'كاتافلا', swap: 'كاتفالام', variant: null, phonetic: null, latin: 'cataflam' } },
  { id: 35057, ar: 'زيرتك', v: { dec30: 'زيرتيك', drop: 'زيرت', swap: 'زيركت', variant: null, phonetic: null, latin: 'zyrtec' } },
  { id: 84580, ar: 'كلاريتين', v: { dec30: 'كلارتين', drop: 'كلاريتن', swap: 'كلارتيين', variant: null, phonetic: null, latin: 'claritin' } },
  { id: 85392, ar: 'لوسيك', v: { dec30: 'لوزيك', drop: 'لوسك', swap: 'لوسكي', variant: null, phonetic: null, latin: 'losec' } },
  { id: 15008, ar: 'كونترولوك', v: { dec30: 'كنترولوك', drop: 'كونترولو', swap: 'كونترولكو', variant: null, phonetic: null, latin: 'controloc' } },
  { id: 19522, ar: 'جلوكوفاج', v: { dec30: 'جلوكوفاح', drop: 'جلوكوفا', swap: 'جلوكوفجا', variant: null, phonetic: null, latin: 'glucophage' } },
  { id: 14649, ar: 'كليكسان', v: { dec30: 'كلكسان', drop: 'كليكسا', swap: 'كليكسنا', variant: null, phonetic: null, latin: 'clexane' } },
  { id: 14943, ar: 'كونكور', v: { dec30: 'كنكور', drop: 'كونكو', swap: 'كونكرو', variant: null, phonetic: null, latin: 'concor' } },
  { id: 84328, ar: 'كابوتين', v: { dec30: 'كابوتن', drop: 'كابوتي', swap: 'كابتوني', variant: null, phonetic: null, latin: 'capoten' } },
  { id: 11015, ar: 'اموكسيل', v: { dec30: 'اموكسيل', drop: 'اموكس', swap: 'اموكسلي', variant: 'أموكسيل', phonetic: 'اموكسل', latin: 'amoxil' } },
  { id: 18337, ar: 'فلاجيل', v: { dec30: 'فلاجل', drop: 'فلاجي', swap: 'فلاجلي', variant: null, phonetic: null, latin: 'flagyl' } },
  { id: 80822, ar: 'داونيل', v: { dec30: 'دونيل', drop: 'داونل', swap: 'داونلي', variant: null, phonetic: null, latin: 'daonil' } },
  { id: 33683, ar: 'فنتولين', v: { dec30: 'فنتولن', drop: 'فنتولي', swap: 'فنتولني', variant: null, phonetic: 'فينتولين', latin: 'ventolin' } },
  { id: 12525, ar: 'بيتادين', v: { dec30: 'بتادين', drop: 'بيتادن', swap: 'بيتادني', variant: null, phonetic: null, latin: 'betadine' } },
  { id: 27992, ar: 'تلفاست', v: { dec30: 'تلفست', drop: 'تلفاس', swap: 'تلفسات', variant: null, phonetic: null, latin: 'telfast' } },
  { id: 22781, ar: 'ليبيتور', v: { dec30: 'لبيتور', drop: 'ليبيتر', swap: 'ليبوتير', variant: null, phonetic: 'لبتور', latin: 'lipitor' } },
  { id: 15227, ar: 'كريستور', v: { dec30: 'كرستور', drop: 'كريستر', swap: 'كرستوير', variant: null, phonetic: null, latin: 'crestor' } },
  { id: 11313, ar: 'انتينال', v: { dec30: 'انتينال', drop: 'انتينا', swap: 'انتينلا', variant: 'أنتينال', phonetic: 'انتنال', latin: 'antinal' } },
];

/** Queries that are not a medicine name: the matcher must abstain rather than invent one. */
export const NEGATIVES = ['ززززززز', 'خخخخخ', 'qqqqqq', 'كورونا', 'شامبو', 'فيتامين', 'كريم مرطب', 'دوا للصداع', 'حاجه للبرد'];
