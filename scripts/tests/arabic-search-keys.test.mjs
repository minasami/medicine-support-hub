import test from 'node:test';
import assert from 'node:assert/strict';
import { importWebModule } from './bundle-ts.mjs';

const norm = await importWebModule('src/lib/arabic-normalize.ts');
const fuzzy = await importWebModule('src/lib/arabic-fuzzy-match.ts');
const translit = await importWebModule('src/lib/arabic-transliterate.ts');
const searchNorm = await importWebModule('src/lib/search-normalize.ts');
const core = await importWebModule('src/lib/catalog-search-core.ts');

test('one shared normaliser: alef/hamza, taa marbuta, alef maqsura, tatweel, diacritics, digits, bidi marks', () => {
  const cases = [['أَنْتِينَال', 'انتينال'], ['إسبرين', 'اسبرين'], ['آمـــوكسيل', 'اموكسيل'], ['ميلجة', 'ميلجه'],
    ['مستشفى', 'مستشفي'], ['٥٠٠ مجم', '500 مجم'], ['\u202bبنادول\u202c', 'بنادول'], ['Panadol-Extra', 'panadol extra']];
  for (const [input, want] of cases) {
    assert.equal(norm.normalizeSearchKey(input), want, input);
    assert.equal(searchNorm.normalizeSearchKey(input), want, input);
    assert.equal(fuzzy.normalizeArabicDrugName(input), want, input);
  }
  assert.deepEqual(translit.arabicDrugDictLookup('بَارَاسِيتَامُول'), translit.arabicDrugDictLookup('باراسيتامول'));
});

test('sound-alike and skeleton keys (typo candidates only)', () => {
  assert.equal(norm.arabicSoundToken('زيثرون'), norm.arabicSoundToken('زيسرون'));
  assert.equal(norm.arabicSoundToken('اوغمنتين'), norm.arabicSoundToken('اوجمنتين'));
  assert.equal(norm.arabicSoundToken('فلاچيل'), norm.arabicSoundToken('فلاجيل'));
  assert.equal(norm.arabicSoundToken('قطرة'.replace('ة', 'ه')), 'كتره');
  assert.equal(norm.arabicSoundToken('البنادول'), 'بنادول');
  assert.equal(norm.arabicSoundToken('الم'), 'الم', 'article kept when < 3 letters would remain');
  assert.equal(norm.arabicSkeletonToken('كاتافلام'), norm.arabicSkeletonToken('كتفلم'));
  assert.equal(norm.arabicSkeletonToken('اوجمنتين'), norm.arabicSkeletonToken('اجمنتن'));
  assert.equal(norm.arabicSoundToken('panadol'), 'panadol', 'Latin untouched');
});

const rows = [
  { canonical_id: 1, name_en: 'PANADOL 500MG', name_ar: 'بنادول 500 مجم', scientific_name: 'PARACETAMOL(ACETAMINOPHEN)' },
  { canonical_id: 2, name_en: 'PANADOL EXTRA', name_ar: 'بنادول اكسترا', scientific_name: 'Active Ingredient' },
  { canonical_id: 3, name_en: 'PANADOL NIGHT', name_ar: 'بنادول نايت', scientific_name: 'PARACETAMOL+DIPHENHYDRAMINE' },
  { canonical_id: 4, name_en: 'PENDULINE SHAMPOO', name_ar: 'بندولين شامبو', product_type: 'cosmetic' },
  { canonical_id: 5, name_en: 'CATAFLAM 50MG', name_ar: 'كاتافلام 50 مجم', scientific_name: 'DICLOFENAC POTASSIUM' },
  { canonical_id: 6, name_en: 'XITHRONE 500MG', name_ar: 'زيثرون 500 مجم', scientific_name: 'AZITHROMYCIN' },
  { canonical_id: 7, name_en: 'MILGA', name_ar: 'ميلجا', scientific_name: 'Active Ingredient' },
  { canonical_id: 8, name_en: 'ABC (CANCELLED)', name_ar: 'ملغي' },
];
const idx = () => new core.CatalogSearchIndex({ version: 't', dataAsOf: null, medicines: rows });
const ids = (q) => idx().search({ term: q, limit: 10 }).items.map(i => i.canonical_id);

test('exact and prefix matches keep their rank; typo matches never outrank them', () => {
  assert.equal(ids('panadol')[0], 1);
  assert.deepEqual(ids('بنادول').slice(0, 3).sort(), [1, 2, 3]);
  assert.equal(ids('بندولين')[0], 4, 'exact Penduline still first for its own name');
  assert.equal(ids('كاتافلام')[0], 5);
});

test('Arabic typos: dropped vowels, ث/س, ال prefix, Egyptian spelling', () => {
  assert.ok(ids('بندول').slice(0, 3).includes(1), 'بندول → Panadol before Penduline');
  assert.equal(ids('كتفلم')[0], 5);
  assert.equal(ids('زسرون')[0], 6);
  assert.ok(ids('البنادول').includes(1));
  assert.ok(!ids('ميلجه').includes(8), '3-letter skeletons do not collide with ملغي');
});

test('generic → brand via ingredient, incl. brand-family hint for rows with a placeholder ingredient', () => {
  const hints = core.brandIngredientHints(rows);
  assert.equal(hints.get(0), undefined, 'rows with a real ingredient get no hint');
  assert.match(hints.get(rows.findIndex(r => r.canonical_id === 2)), /paracetamol/);
  const r = ids('باراسيتامول');
  assert.ok(r.includes(1) && r.includes(2) && r.includes(3), JSON.stringify(r));
  assert.ok(!ids('active').includes(2), 'placeholder text is not searchable');
});

const forms = await importWebModule('src/lib/form-words.ts');

test('Latin/Arabizi sound-alike key (typo candidates only)', () => {
  assert.equal(norm.latinSoundToken('bandol'), norm.latinSoundToken('panadol'));
  assert.equal(norm.latinSoundToken('kitofan'), norm.latinSoundToken('ketofan'));
  assert.equal(norm.latinSoundToken('glocophage'), norm.latinSoundToken('glucophage'));
  assert.equal(norm.latinSoundToken('voltarin'), norm.latinSoundToken('voltaren'));
  assert.equal(norm.latinSoundToken('بنادول'), 'بنادول', 'Arabic untouched');
  assert.equal(norm.latinSoundToken('500'), '500');
});

test('form words are optional and only boost within a tier', () => {
  assert.deepEqual(forms.splitFormWords('لبوس كيتوفان'), { core: 'كيتوفان', groups: ['supp'] });
  assert.deepEqual(forms.splitFormWords('شراب بروفين للاطفال'), { core: 'بروفين', groups: ['syrup', 'ped'] });
  assert.deepEqual(forms.splitFormWords('فوار سي').groups, [], 'core < 4 letters keeps the query intact');
  assert.deepEqual(forms.splitFormWords('شراب').groups, [], 'a form word alone is still a normal query');
  const r = [
    { canonical_id: 1, name_en: 'KETOFAN 25 MG 20 TABS', name_ar: 'كيتوفان 25 مجم 20 قرص' },
    { canonical_id: 2, name_en: 'KETOFAN 100 MG 5 SUPP.', name_ar: 'كيتوفان 100 مجم 5 اقماع' },
    { canonical_id: 3, name_en: 'GLYCERIN ADULT 6 SUPP', name_ar: 'جلسرين لبوس' },
    { canonical_id: 4, name_en: 'PANADOL EXTRA', name_ar: 'بنادول اكسترا' },
  ];
  const ix = new core.CatalogSearchIndex({ version: 'f', dataAsOf: null, medicines: r });
  const got = ix.search({ term: 'لبوس كيتوفان', limit: 10 }).items.map(i => i.canonical_id);
  assert.deepEqual(got.slice(0, 2), [2, 1]);
  assert.ok(!got.includes(3), 'a row matching only the form word is not returned');
  assert.ok(ix.search({ term: 'bandol', limit: 10 }).items.some(i => i.canonical_id === 4));
});
