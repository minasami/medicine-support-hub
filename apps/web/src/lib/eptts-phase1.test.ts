/**
 * EPTTS Phase 1 CSV helper checks.
 * Run: npx tsx apps/web/src/lib/eptts-phase1.test.ts
 */
import {
  buildTemplateCsv,
  buildWorkedExampleCsv,
  hasValidGs1CheckDigit,
  validateEpttsPhase1Csv,
} from "./eptts-phase1";

function assert(cond: boolean, msg: string) {
  if (!cond) throw new Error(msg);
  console.log("ok:", msg);
}

assert(hasValidGs1CheckDigit("04065270805843"), "official example GTIN check digit");
assert(hasValidGs1CheckDigit("035045800000002012"), "official example SSCC check digit");
assert(hasValidGs1CheckDigit("5413868000009"), "official example GLN check digit");
assert(!hasValidGs1CheckDigit("04065270805844"), "wrong GTIN check digit rejected");

const template = buildTemplateCsv();
const templateResult = validateEpttsPhase1Csv(template);
assert(templateResult.ok, "empty template is valid (header only)");
assert(templateResult.rowCount === 0, "template has no data rows");

const example = buildWorkedExampleCsv();
const exampleResult = validateEpttsPhase1Csv(example);
assert(exampleResult.ok, "worked example validates");
assert(exampleResult.rowCount === 17, "worked example has 17 data rows");
assert(exampleResult.uniqueSgtins === 6, "worked example unique SGTINs");
assert(exampleResult.distinctLots.length === 1, "worked example single lot");

const badHeader = validateEpttsPhase1Csv("seqNo,wrong\n1,commissioning\n");
assert(!badHeader.ok, "wrong header fails");
assert(
  badHeader.issues.some((issue) => issue.code === "header_mismatch"),
  "header mismatch code",
);

const badOrder = example.replace("2026-03-05T12:30:00.000Z", "2026-03-05T09:00:00.000Z");
const orderResult = validateEpttsPhase1Csv(badOrder);
assert(
  orderResult.issues.some((issue) => issue.code === "event_time_order"),
  "descending eventTime fails",
);

console.log("eptts-phase1 tests passed");
