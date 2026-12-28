import { strict as assert } from "node:assert";
import { test } from "node:test";
import { parseCheckoutSelection } from "../src/utils/checkout-selection.ts";

test("direct Buy Now preserves exact product and quantity without cart selection", () => {
  assert.deepEqual(parseCheckoutSelection({ productId: "301", quantity: 2 }), {
    productId: "301",
    quantity: 2,
  });
});
test("normal cart checkout preserves selected IDs only", () => {
  assert.deepEqual(
    parseCheckoutSelection({ selectedCartItemIds: ["601", "602"] }),
    { selectedCartItemIds: ["601", "602"] },
  );
});
test("rejects ambiguous direct/cart selection", () => {
  assert.equal(
    parseCheckoutSelection({
      productId: "301",
      quantity: 2,
      selectedCartItemIds: ["601"],
    }),
    null,
  );
  assert.equal(
    parseCheckoutSelection({
      productId: "301",
      quantity: 2,
      selectedCartItemIds: [],
    }),
    null,
  );
});
test("rejects missing, malformed and duplicate cart selections", () => {
  for (const state of [
    null,
    {},
    { selectedCartItemIds: [] },
    { selectedCartItemIds: ["0"] },
    { selectedCartItemIds: ["1", "1"] },
  ])
    assert.equal(parseCheckoutSelection(state), null);
});
test("rejects unsafe direct quantities and product IDs", () => {
  for (const quantity of [
    undefined,
    null,
    0,
    -1,
    1.2,
    "2",
    Number.MAX_SAFE_INTEGER + 1,
  ])
    assert.equal(parseCheckoutSelection({ productId: "301", quantity }), null);
  assert.equal(
    parseCheckoutSelection({ productId: "invalid", quantity: 2 }),
    null,
  );
});
