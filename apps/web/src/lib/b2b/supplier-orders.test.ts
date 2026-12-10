import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BUYER_CANCELLABLE,
  SUPPLIER_COMMISSION_RATE,
  SUPPLIER_TRANSITIONS,
  cartSubtotal,
  commissionFor,
  formatEgp,
  nextStatusesFor,
  toNumber,
} from "./supplier-orders.ts";

test("commission is 2% rounded to the piaster, the same way the database rounds it", () => {
  assert.equal(SUPPLIER_COMMISSION_RATE, 0.02);
  assert.equal(commissionFor(678.5), 13.57);
  assert.equal(commissionFor(125.5), 2.51);
  assert.equal(commissionFor(0), 0);
  assert.equal(commissionFor(0.25), 0.01, "half a piaster rounds up, as round() does in SQL");
});

test("the cart total is summed in piasters, not floats", () => {
  assert.equal(cartSubtotal([{ unit_price_egp: "125.50", quantity: 4 }, { unit_price_egp: "88.25", quantity: 2 }]), 678.5);
  assert.equal(cartSubtotal([{ unit_price_egp: 0.1, quantity: 3 }]), 0.3);
  assert.equal(cartSubtotal([{ unit_price_egp: "10.00", quantity: 0 }]), 0);
});

test("numeric strings from the API never become NaN in the UI", () => {
  assert.equal(toNumber("125.50"), 125.5);
  assert.equal(toNumber(null), 0);
  assert.equal(toNumber(undefined), 0);
  assert.equal(toNumber("oops"), 0);
  assert.equal(formatEgp("13.5"), "13.50 EGP");
});

test("the supplier moves an order forward one step at a time and can cancel until it is delivered", () => {
  assert.deepEqual(nextStatusesFor("placed", "supplier"), ["confirmed", "cancelled"]);
  assert.deepEqual(nextStatusesFor("ready", "supplier"), ["delivered", "cancelled"]);
  assert.deepEqual(nextStatusesFor("delivered", "supplier"), []);
  assert.deepEqual(nextStatusesFor("cancelled", "supplier"), []);
  assert.ok(!SUPPLIER_TRANSITIONS.placed.includes("delivered"));
});

test("a buyer can only cancel, and only before the supplier starts", () => {
  assert.deepEqual(nextStatusesFor("placed", "buyer"), ["cancelled"]);
  assert.deepEqual(nextStatusesFor("confirmed", "buyer"), ["cancelled"]);
  assert.deepEqual(nextStatusesFor("preparing", "buyer"), []);
  assert.deepEqual(BUYER_CANCELLABLE, ["placed", "confirmed"]);
});

test("an admin sees the supplier's moves", () => {
  assert.deepEqual(nextStatusesFor("preparing", "admin"), ["ready", "cancelled"]);
});
