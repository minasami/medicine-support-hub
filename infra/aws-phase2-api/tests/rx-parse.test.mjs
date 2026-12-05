import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePrescriptionText } from '../lambda/rx-parse.mjs';

test('English lines: name, dose, frequency, duration', () => {
  const { medicines, average } = parsePrescriptionText('Augmentin 1g bid 7 days\nPanadol 500 mg tid');
  assert.equal(medicines.length, 2);
  assert.deepEqual(medicines[0], { drug_name: 'Augmentin', dose: '1g', frequency: 'bid', duration: '7 days', confidence: 0.72 });
  assert.equal(medicines[1].drug_name, 'Panadol'); assert.equal(medicines[1].dose, '500 mg'); assert.equal(medicines[1].frequency, 'tid');
  assert.equal(average, 0.72);
});
test('Arabic lines with Arabic-Indic digits', () => {
  const { medicines } = parsePrescriptionText('أوجمنتين ١ جم مرتين يوميا لمدة ٧ ايام\nبانادول ٥٠٠ مجم');
  assert.equal(medicines.length, 2);
  assert.match(medicines[0].drug_name, /^أوجمنتين/); assert.equal(medicines[0].dose, '1 جم');
  assert.equal(medicines[1].dose, '500 مجم');
});
test('a weak line is kept and marked low confidence', () => {
  const { medicines, average } = parsePrescriptionText('Cetrizine\nVentolin 2 puffs');
  assert.equal(medicines.length, 2);
  assert.equal(medicines[0].drug_name, 'Cetrizine'); assert.equal(medicines[0].confidence, 0.55);
  assert.ok(medicines.every(m => m.confidence < 0.8));
  assert.ok(average < 0.8);
});
test('paperwork lines and symbols are skipped', () => {
  const { medicines } = parsePrescriptionText('Dr. Ahmed\nDate 12/5/2026\n-----\n٣٤٥\nBrufen 400 mg');
  assert.deepEqual(medicines.map(m => m.drug_name), ['Brufen']);
});
test('text that parses nothing gives no items and no average', () => {
  for (const t of ['', '   \n  ', '123 456\n!!!', undefined, null]) {
    const r = parsePrescriptionText(t);
    assert.deepEqual(r, { medicines: [], average: null });
  }
});
test('long input is capped at 12 lines and 256-char names', () => {
  const many = Array.from({ length: 30 }, (_, i) => `Drug${'x'.repeat(300)}${i}`).join('\n');
  const { medicines } = parsePrescriptionText(many);
  assert.equal(medicines.length, 12); assert.ok(medicines.every(m => m.drug_name.length <= 256));
});
