import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_LINE_QTY,
  MENU_ERROR_TEXT,
  QTY_HINT_TEXT,
  UPDATING_TOTALS_TEXT,
  addFeedbackText,
  cartKey,
  createRequestSequence,
  describeLine,
  emptyMenuIndex,
  indexMenu,
  isValidMenu,
  isValidQuote,
  lineLabels,
  linePriceFor,
  linePriceText,
  parseQty,
  quoteErrorText,
  quotedLines,
  totalsNoteText,
  unitPriceCents,
} from "../public/js/menu-logic.js";
import { addItem, emptyCart, itemCount } from "../public/js/cart.js";

const MENU = {
  currency: "EUR",
  sizes: [
    { id: "S", label: "Small 25 cm", multiplier: 0.8 },
    { id: "M", label: "Medium 30 cm", multiplier: 1.0 },
    { id: "L", label: "Large 35 cm", multiplier: 1.3 },
  ],
  pizzas: [
    { id: "margherita", name: "Margherita", description: "Tomato, mozzarella, basil", basePriceCents: 800, vegetarian: true },
    { id: "pepperoni", name: "Pepperoni", description: "Tomato, mozzarella, pepperoni", basePriceCents: 1000, vegetarian: false },
  ],
  extras: [
    { id: "cheese", name: "Extra cheese", priceCents: 150 },
    { id: "olives", name: "Olives", priceCents: 100 },
  ],
};

const index = indexMenu(MENU);
const pepperoniL = { pizzaId: "pepperoni", size: "L", extras: ["cheese"], qty: 2 };

test("indexMenu builds id lookups and tolerates a missing menu", () => {
  assert.equal(index.pizzas.get("pepperoni").name, "Pepperoni");
  assert.equal(index.sizes.get("L").multiplier, 1.3);
  assert.equal(index.extras.get("cheese").priceCents, 150);
  for (const bad of [null, undefined, {}, { pizzas: "x" }]) {
    const empty = indexMenu(bad);
    assert.equal(empty.pizzas.size + empty.sizes.size + empty.extras.size, 0);
  }
  assert.equal(emptyMenuIndex().pizzas.size, 0);
});

test("isValidMenu requires pizzas and sizes arrays", () => {
  assert.equal(isValidMenu(MENU), true);
  assert.equal(isValidMenu(null), false);
  assert.equal(isValidMenu({ pizzas: [] }), false);
  assert.equal(isValidMenu({ sizes: [] }), false);
});

test("unitPriceCents follows the SPEC pricing rule", () => {
  assert.equal(unitPriceCents(index, pepperoniL), 1450);
  assert.equal(unitPriceCents(index, { pizzaId: "margherita", size: "S", extras: [] }), 640);
  assert.equal(unitPriceCents(index, { pizzaId: "nope", size: "M", extras: [] }), null);
  assert.equal(unitPriceCents(index, { pizzaId: "pepperoni", size: "XL", extras: [] }), null);
  assert.equal(unitPriceCents(index, { pizzaId: "pepperoni", size: "M", extras: ["gold"] }), null);
  assert.equal(unitPriceCents(emptyMenuIndex(), pepperoniL), null);
});

test("describeLine gives name, size label and extras; falls back to ids", () => {
  assert.equal(describeLine(index, pepperoniL), "Pepperoni, Large 35 cm, Extra cheese");
  assert.equal(describeLine(index, { pizzaId: "margherita", size: "M", extras: [] }), "Margherita, Medium 30 cm");
  assert.equal(describeLine(emptyMenuIndex(), pepperoniL), "pepperoni, L, cheese");
});

test("lineLabels start with the visible text and share one description", () => {
  const labels = lineLabels("Pepperoni, Large 35 cm, Extra cheese");
  assert.equal(labels.qty, "Qty, Pepperoni, Large 35 cm, Extra cheese");
  assert.equal(labels.remove, "Remove Pepperoni, Large 35 cm, Extra cheese");
  assert.equal(labels.removed, "Removed Pepperoni, Large 35 cm, Extra cheese");
  assert.equal(labels.capped, "Maximum 20 per line: Pepperoni, Large 35 cm, Extra cheese set to 20.");
});

test("linePriceText formats unit x qty = line", () => {
  assert.equal(linePriceText(1450, 2), "14.50 € × 2 = 29.00 €");
  assert.equal(linePriceText(1450, 2, 2900), "14.50 € × 2 = 29.00 €");
});

test("linePriceFor prefers the quoted line, else estimates, else empty", () => {
  assert.equal(linePriceFor(index, pepperoniL, { unitCents: 1500, lineCents: 3000 }), "15.00 € × 2 = 30.00 €");
  assert.equal(linePriceFor(index, pepperoniL, { unitCents: 1500 }), "15.00 € × 2 = 30.00 €");
  assert.equal(linePriceFor(index, pepperoniL, undefined), "14.50 € × 2 = 29.00 €");
  assert.equal(linePriceFor(index, pepperoniL, { unitCents: "x" }), "14.50 € × 2 = 29.00 €");
  assert.equal(linePriceFor(emptyMenuIndex(), pepperoniL, undefined), "");
});

test("quotedLines returns lines only when the quote matches the cart", () => {
  const cart = { mode: "delivery", items: [pepperoniL] };
  const lines = [{ unitCents: 1450, lineCents: 2900 }];
  const lastQuote = { key: cartKey(cart), quote: { lines } };
  assert.deepEqual(quotedLines(lastQuote, cart), lines);
  assert.deepEqual(quotedLines(lastQuote, { mode: "pickup", items: [pepperoniL] }), []);
  assert.deepEqual(quotedLines(lastQuote, { mode: "delivery", items: [{ ...pepperoniL, qty: 3 }] }), []);
  assert.deepEqual(quotedLines(null, cart), []);
  assert.deepEqual(quotedLines({ key: cartKey(cart), quote: {} }, cart), []);
});

test("cartKey changes with mode and items", () => {
  const a = cartKey({ mode: "delivery", items: [pepperoniL] });
  assert.equal(a, cartKey({ mode: "delivery", items: [{ ...pepperoniL }] }));
  assert.notEqual(a, cartKey({ mode: "pickup", items: [pepperoniL] }));
  assert.notEqual(a, cartKey({ mode: "delivery", items: [] }));
});

test("parseQty accepts whole numbers >= 1 and rejects everything else", () => {
  assert.equal(parseQty("3"), 3);
  assert.equal(parseQty(" 7 "), 7);
  assert.equal(parseQty("25"), 25);
  for (const bad of ["", "0", "-2", "2.5", "abc", "1e2", " "]) {
    assert.equal(parseQty(bad), null, JSON.stringify(bad));
  }
});

test("addFeedbackText: normal add, partial add at the cap, nothing added", () => {
  const description = "Pepperoni, Large 35 cm";
  assert.equal(
    addFeedbackText({ description, requested: 2, added: 2, cartCount: 2 }),
    "Added 2 x Pepperoni, Large 35 cm. Cart: 2 items.",
  );
  assert.equal(
    addFeedbackText({ description, requested: 1, added: 1, cartCount: 1 }),
    "Added 1 x Pepperoni, Large 35 cm. Cart: 1 item.",
  );
  assert.equal(
    addFeedbackText({ description, requested: 5, added: 2, cartCount: 20 }),
    "Added 2 x Pepperoni, Large 35 cm. Maximum 20 per line. Cart: 20 items.",
  );
  assert.equal(
    addFeedbackText({ description, requested: 1, added: 0, cartCount: 20 }),
    "Pepperoni, Large 35 cm is already at the maximum of 20 per line. Cart: 20 items.",
  );
});

test("cap detection from the itemCount difference around addItem", () => {
  const item = { pizzaId: "pepperoni", size: "L", extras: [], qty: 18 };
  let cart = addItem(emptyCart(), item);
  const before = itemCount(cart);
  cart = addItem(cart, { ...item, qty: 5 });
  assert.equal(itemCount(cart) - before, 2);
  const full = itemCount(cart);
  cart = addItem(cart, { ...item, qty: 1 });
  assert.equal(itemCount(cart) - full, 0);
  assert.equal(itemCount(addItem(emptyCart(), { ...item, qty: 25 })), MAX_LINE_QTY);
});

test("quoteErrorText covers network, server message, bare status and bad body", () => {
  assert.equal(quoteErrorText(null, null), "Cannot reach the server. Totals are unavailable, please try again.");
  assert.equal(
    quoteErrorText(400, { error: { code: "BAD_QTY", message: "Qty must be 1 to 20" } }),
    "Totals unavailable: Qty must be 1 to 20",
  );
  assert.equal(quoteErrorText(500, null), "Totals unavailable (server error 500). Please try again.");
  assert.equal(quoteErrorText(502, { error: { message: "   " } }), "Totals unavailable (server error 502). Please try again.");
  assert.equal(quoteErrorText(200, { nope: true }), "Totals unavailable: unexpected server response. Please try again.");
});

test("isValidQuote requires integer cents for subtotal, fee and total", () => {
  assert.equal(isValidQuote({ subtotalCents: 2900, deliveryFeeCents: 0, totalCents: 2900, lines: [] }), true);
  assert.equal(isValidQuote(null), false);
  assert.equal(isValidQuote({ subtotalCents: 2900, deliveryFeeCents: 0 }), false);
  assert.equal(isValidQuote({ subtotalCents: 29.5, deliveryFeeCents: 0, totalCents: 29.5 }), false);
});

test("totalsNoteText notes free delivery only for delivery mode", () => {
  assert.equal(totalsNoteText("delivery", { deliveryFeeCents: 0 }), "Free delivery applied.");
  assert.equal(totalsNoteText("delivery", { deliveryFeeCents: 250 }), "");
  assert.equal(totalsNoteText("pickup", { deliveryFeeCents: 0 }), "");
});

test("createRequestSequence: only the latest request is current", () => {
  const sequence = createRequestSequence();
  const first = sequence.next();
  assert.equal(sequence.isCurrent(first), true);
  const second = sequence.next();
  assert.equal(sequence.isCurrent(first), false);
  assert.equal(sequence.isCurrent(second), true);
  const other = createRequestSequence();
  other.next();
  other.next();
  assert.equal(sequence.isCurrent(second), true);
});

test("status texts are non-empty and mention the limits", () => {
  assert.match(MENU_ERROR_TEXT, /menu is unavailable/i);
  assert.match(MENU_ERROR_TEXT, /Retry/);
  assert.equal(QTY_HINT_TEXT, "Enter a whole number from 1 to 20.");
  assert.equal(UPDATING_TOTALS_TEXT, "Updating totals…");
});
