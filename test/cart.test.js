import { test } from "node:test";
import assert from "node:assert/strict";
import {
  emptyCart,
  loadCart,
  saveCart,
  addItem,
  removeItem,
  setQty,
  setMode,
  clearCart,
  itemCount,
} from "../public/js/cart.js";
import { formatCents } from "../public/js/format.js";

const KEY = "pizzaswarm.cart.v1";

function mockStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
  };
}

function deepFreeze(value) {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function sampleCart() {
  return {
    mode: "delivery",
    items: [
      { pizzaId: "margherita", size: "M", extras: ["cheese"], qty: 2 },
      { pizzaId: "pepperoni", size: "L", extras: [], qty: 1 },
    ],
  };
}

// emptyCart

test("emptyCart returns delivery mode with no items", () => {
  assert.deepEqual(emptyCart(), { mode: "delivery", items: [] });
});

test("emptyCart returns a fresh object each time", () => {
  const a = emptyCart();
  const b = emptyCart();
  assert.notEqual(a, b);
  assert.notEqual(a.items, b.items);
  a.items.push({ pizzaId: "x", size: "M", extras: [], qty: 1 });
  assert.deepEqual(b, { mode: "delivery", items: [] });
});

// loadCart

test("loadCart returns empty cart when key missing", () => {
  assert.deepEqual(loadCart(mockStorage()), { mode: "delivery", items: [] });
});

test("loadCart returns empty cart for corrupt JSON", () => {
  const storage = mockStorage({ [KEY]: "{not json" });
  assert.deepEqual(loadCart(storage), { mode: "delivery", items: [] });
});

test("loadCart returns empty cart for wrong-shape JSON", () => {
  for (const raw of ["null", "42", '"text"', "[]", "true"]) {
    const storage = mockStorage({ [KEY]: raw });
    assert.deepEqual(loadCart(storage), { mode: "delivery", items: [] }, raw);
  }
});

test("loadCart returns empty cart when storage is missing or broken", () => {
  assert.deepEqual(loadCart(null), { mode: "delivery", items: [] });
  assert.deepEqual(loadCart(undefined), { mode: "delivery", items: [] });
  assert.deepEqual(loadCart({}), { mode: "delivery", items: [] });
  const broken = {
    getItem() {
      throw new Error("boom");
    },
    setItem() {},
    removeItem() {},
  };
  assert.deepEqual(loadCart(broken), { mode: "delivery", items: [] });
});

test("loadCart defaults invalid mode to delivery and keeps valid modes", () => {
  const invalid = mockStorage({
    [KEY]: JSON.stringify({ mode: "drone", items: [] }),
  });
  assert.deepEqual(loadCart(invalid), { mode: "delivery", items: [] });

  const pickup = mockStorage({
    [KEY]: JSON.stringify({ mode: "pickup", items: [] }),
  });
  assert.deepEqual(loadCart(pickup), { mode: "pickup", items: [] });

  const missingMode = mockStorage({ [KEY]: JSON.stringify({ items: [] }) });
  assert.deepEqual(loadCart(missingMode), { mode: "delivery", items: [] });
});

test("loadCart sanitizes items: dedupes and sorts extras, clamps qty, drops invalid lines", () => {
  const storage = mockStorage({
    [KEY]: JSON.stringify({
      mode: "delivery",
      items: [
        { pizzaId: "veggie", size: "S", extras: ["olives", "cheese", "olives"], qty: 25 },
        { pizzaId: "pepperoni", size: "L", extras: [], qty: 0 },
        { pizzaId: 123, size: "M", extras: [], qty: 1 },
        { pizzaId: "hawaiian", size: 42, extras: [], qty: 1 },
        { pizzaId: "diavola", size: "M", extras: ["jalapenos", 7, null, "ham"], qty: 3 },
        { pizzaId: "quattro", size: "M", extras: "cheese", qty: 2 },
        null,
        "junk",
        { pizzaId: "margherita", size: "M", qty: 2 },
        { pizzaId: "veggie", size: "M", extras: [], qty: "two" },
        { size: "M", extras: [], qty: 1 },
      ],
    }),
  });
  assert.deepEqual(loadCart(storage), {
    mode: "delivery",
    items: [
      { pizzaId: "veggie", size: "S", extras: ["cheese", "olives"], qty: 20 },
      { pizzaId: "pepperoni", size: "L", extras: [], qty: 1 },
      { pizzaId: "diavola", size: "M", extras: ["ham", "jalapenos"], qty: 3 },
      { pizzaId: "quattro", size: "M", extras: [], qty: 2 },
      { pizzaId: "margherita", size: "M", extras: [], qty: 2 },
    ],
  });
});

test("loadCart handles non-array items", () => {
  const storage = mockStorage({
    [KEY]: JSON.stringify({ mode: "pickup", items: "nope" }),
  });
  assert.deepEqual(loadCart(storage), { mode: "pickup", items: [] });
});

// saveCart

test("saveCart writes normalized JSON under pizzaswarm.cart.v1 and round-trips via loadCart", () => {
  const storage = mockStorage();
  const cart = {
    mode: "pickup",
    items: [{ pizzaId: "pepperoni", size: "L", extras: ["cheese", "ham", "cheese"], qty: 2 }],
  };
  const saved = saveCart(cart, storage);
  assert.equal(storage.getItem(KEY), JSON.stringify(saved));
  assert.deepEqual(saved, {
    mode: "pickup",
    items: [{ pizzaId: "pepperoni", size: "L", extras: ["cheese", "ham"], qty: 2 }],
  });
  assert.deepEqual(loadCart(storage), saved);
});

test("saveCart clamps qty and defaults invalid mode", () => {
  const storage = mockStorage();
  const saved = saveCart(
    { mode: "teleport", items: [{ pizzaId: "veggie", size: "M", extras: [], qty: 99 }] },
    storage,
  );
  assert.deepEqual(saved, {
    mode: "delivery",
    items: [{ pizzaId: "veggie", size: "M", extras: [], qty: 20 }],
  });
  assert.deepEqual(loadCart(storage), saved);
});

test("saveCart returns a new normalized copy without mutating its argument", () => {
  const storage = mockStorage();
  const cart = sampleCart();
  const snapshot = JSON.stringify(cart);
  const saved = saveCart(cart, storage);
  assert.notEqual(saved, cart);
  assert.notEqual(saved.items, cart.items);
  assert.notEqual(saved.items[0], cart.items[0]);
  assert.notEqual(saved.items[0].extras, cart.items[0].extras);
  assert.equal(JSON.stringify(cart), snapshot);
});

// addItem

test("addItem appends a new line to an empty cart", () => {
  const result = addItem(emptyCart(), { pizzaId: "margherita", size: "M", extras: [], qty: 1 });
  assert.deepEqual(result, {
    mode: "delivery",
    items: [{ pizzaId: "margherita", size: "M", extras: [], qty: 1 }],
  });
});

test("addItem defaults qty to 1 and sorts/dedupes extras", () => {
  const result = addItem(emptyCart(), {
    pizzaId: "veggie",
    size: "S",
    extras: ["olives", "cheese", "olives"],
  });
  assert.deepEqual(result.items, [
    { pizzaId: "veggie", size: "S", extras: ["cheese", "olives"], qty: 1 },
  ]);
});

test("addItem merges same pizza, size and extras (order-insensitive extras)", () => {
  const cart = sampleCart();
  const result = addItem(cart, {
    pizzaId: "margherita",
    size: "M",
    extras: ["cheese"],
    qty: 3,
  });
  assert.equal(result.items.length, 2);
  assert.deepEqual(result.items[0], {
    pizzaId: "margherita",
    size: "M",
    extras: ["cheese"],
    qty: 5,
  });

  const unordered = addItem(
    {
      mode: "delivery",
      items: [{ pizzaId: "veggie", size: "M", extras: ["cheese", "olives"], qty: 1 }],
    },
    { pizzaId: "veggie", size: "M", extras: ["olives", "cheese"], qty: 2 },
  );
  assert.deepEqual(unordered.items, [
    { pizzaId: "veggie", size: "M", extras: ["cheese", "olives"], qty: 3 },
  ]);
});

test("addItem does not merge when extras or size differ", () => {
  const cart = sampleCart();
  const differentExtras = addItem(cart, {
    pizzaId: "margherita",
    size: "M",
    extras: [],
    qty: 1,
  });
  assert.equal(differentExtras.items.length, 3);

  const differentSize = addItem(cart, {
    pizzaId: "margherita",
    size: "L",
    extras: ["cheese"],
    qty: 1,
  });
  assert.equal(differentSize.items.length, 3);

  const differentPizza = addItem(cart, {
    pizzaId: "veggie",
    size: "M",
    extras: ["cheese"],
    qty: 1,
  });
  assert.equal(differentPizza.items.length, 3);
});

test("addItem clamps qty to 20 on a fresh line and on merge", () => {
  const fresh = addItem(emptyCart(), { pizzaId: "pepperoni", size: "L", extras: [], qty: 25 });
  assert.equal(fresh.items[0].qty, 20);

  const merged = addItem(
    { mode: "delivery", items: [{ pizzaId: "pepperoni", size: "L", extras: [], qty: 18 }] },
    { pizzaId: "pepperoni", size: "L", extras: [], qty: 5 },
  );
  assert.equal(merged.items.length, 1);
  assert.equal(merged.items[0].qty, 20);
});

test("addItem preserves cart mode", () => {
  const cart = { mode: "pickup", items: [] };
  const result = addItem(cart, { pizzaId: "veggie", size: "M", extras: [], qty: 1 });
  assert.equal(result.mode, "pickup");
});

test("addItem ignores invalid items and returns an unchanged copy", () => {
  const cart = sampleCart();
  for (const bad of [null, undefined, {}, { pizzaId: "x" }, { pizzaId: 1, size: "M" }, "junk"]) {
    const result = addItem(cart, bad);
    assert.deepEqual(result, cart);
    assert.notEqual(result, cart);
  }
});

// removeItem

test("removeItem removes the line at a valid index", () => {
  const result = removeItem(sampleCart(), 0);
  assert.deepEqual(result, {
    mode: "delivery",
    items: [{ pizzaId: "pepperoni", size: "L", extras: [], qty: 1 }],
  });
});

test("removeItem returns unchanged copy for out-of-range indexes", () => {
  const cart = sampleCart();
  for (const index of [-1, 2, 99, 1.5, NaN, "0"]) {
    const result = removeItem(cart, index);
    assert.deepEqual(result, cart);
    assert.notEqual(result, cart);
    assert.notEqual(result.items, cart.items);
  }
});

// setQty

test("setQty sets a normal quantity", () => {
  const result = setQty(sampleCart(), 1, 4);
  assert.equal(result.items[1].qty, 4);
  assert.equal(result.items.length, 2);
});

test("setQty clamps quantities above 20 to 20", () => {
  assert.equal(setQty(sampleCart(), 0, 21).items[0].qty, 20);
  assert.equal(setQty(sampleCart(), 0, 100).items[0].qty, 20);
});

test("setQty removes the line when qty is below 1", () => {
  assert.deepEqual(setQty(sampleCart(), 0, 0).items, [
    { pizzaId: "pepperoni", size: "L", extras: [], qty: 1 },
  ]);
  assert.deepEqual(setQty(sampleCart(), 1, -3).items, [
    { pizzaId: "margherita", size: "M", extras: ["cheese"], qty: 2 },
  ]);
});

test("setQty returns unchanged copy for out-of-range index or non-finite qty", () => {
  const cart = sampleCart();
  assert.deepEqual(setQty(cart, 99, 2), cart);
  assert.deepEqual(setQty(cart, -1, 2), cart);
  assert.deepEqual(setQty(cart, 0, NaN), cart);
  assert.deepEqual(setQty(cart, 0, Infinity), cart);
  assert.deepEqual(setQty(cart, 0, -Infinity), cart);
  assert.deepEqual(setQty(cart, 0, "3"), cart);
  assert.notEqual(setQty(cart, 99, 2), cart);
});

// setMode

test("setMode accepts delivery and pickup", () => {
  const cart = sampleCart();
  assert.equal(setMode(cart, "pickup").mode, "pickup");
  assert.equal(setMode({ ...cart, mode: "pickup" }, "delivery").mode, "delivery");
  assert.deepEqual(setMode(cart, "pickup").items, cart.items);
});

test("setMode returns unchanged copy for invalid modes", () => {
  const cart = sampleCart();
  for (const mode of ["drone", "", null, undefined, 42, {}]) {
    const result = setMode(cart, mode);
    assert.deepEqual(result, cart);
    assert.notEqual(result, cart);
  }
});

// clearCart

test("clearCart removes the cart key from storage", () => {
  const storage = mockStorage();
  saveCart(sampleCart(), storage);
  assert.notEqual(storage.getItem(KEY), null);
  clearCart(storage);
  assert.equal(storage.getItem(KEY), null);
  assert.deepEqual(loadCart(storage), emptyCart());
});

test("clearCart tolerates missing or broken storage", () => {
  assert.doesNotThrow(() => clearCart(null));
  assert.doesNotThrow(() => clearCart(undefined));
  assert.doesNotThrow(() => clearCart({}));
});

// itemCount

test("itemCount is 0 for an empty cart", () => {
  assert.equal(itemCount(emptyCart()), 0);
});

test("itemCount sums quantities", () => {
  assert.equal(itemCount(sampleCart()), 3);
  assert.equal(
    itemCount({
      mode: "pickup",
      items: [
        { pizzaId: "a", size: "S", extras: [], qty: 20 },
        { pizzaId: "b", size: "M", extras: [], qty: 7 },
      ],
    }),
    27,
  );
});

test("itemCount is 0 for invalid carts", () => {
  for (const bad of [null, undefined, 42, "cart", {}, { items: "nope" }, { items: null }, []]) {
    assert.equal(itemCount(bad), 0, JSON.stringify(bad));
  }
});

test("itemCount clamps each line to 1..20 like the other cart functions", () => {
  const line = (qty) => ({ pizzaId: "margherita", size: "M", extras: [], qty });
  assert.equal(itemCount({ items: [line(50)] }), 20);
  assert.equal(itemCount({ items: [line(0.5)] }), 1);
  assert.equal(itemCount({ items: [line(0)] }), 1);
  assert.equal(itemCount({ items: [line(-4)] }), 1);
  assert.equal(itemCount({ items: [line(50), line(0.5), line(3)] }), 24);
});

test("itemCount ignores a line whose qty is the string '3', matching loadCart", () => {
  const cart = { mode: "delivery", items: [{ pizzaId: "margherita", size: "M", extras: [], qty: "3" }] };
  assert.equal(itemCount(cart), 0);
  assert.equal(loadCart(mockStorage({ [KEY]: JSON.stringify(cart) })).items.length, 0);
  const mixed = { items: [cart.items[0], { pizzaId: "veggie", size: "L", extras: [], qty: 2 }] };
  assert.equal(itemCount(mixed), 2);
});

// purity

test("cart operations never mutate their arguments (snapshots)", () => {
  const cart = sampleCart();
  const item = { pizzaId: "veggie", size: "S", extras: ["olives", "cheese"], qty: 2 };
  const cartSnapshot = JSON.stringify(cart);
  const itemSnapshot = JSON.stringify(item);

  addItem(cart, item);
  addItem(cart, { pizzaId: "margherita", size: "M", extras: ["cheese"], qty: 1 });
  removeItem(cart, 0);
  setQty(cart, 0, 9);
  setQty(cart, 0, 0);
  setMode(cart, "pickup");
  saveCart(cart, mockStorage());

  assert.equal(JSON.stringify(cart), cartSnapshot);
  assert.equal(JSON.stringify(item), itemSnapshot);
});

test("cart operations return new objects and deep-copy items/extras", () => {
  const cart = sampleCart();
  const results = [
    addItem(cart, { pizzaId: "veggie", size: "S", extras: [], qty: 1 }),
    removeItem(cart, 0),
    setQty(cart, 0, 5),
    setMode(cart, "pickup"),
    saveCart(cart, mockStorage()),
  ];
  for (const result of results) {
    assert.notEqual(result, cart);
    assert.notEqual(result.items, cart.items);
    for (const line of result.items) {
      for (const original of cart.items) {
        if (line.pizzaId === original.pizzaId) {
          assert.notEqual(line, original);
          assert.notEqual(line.extras, original.extras);
        }
      }
    }
  }
});

test("cart operations work on deep-frozen inputs", () => {
  const cart = deepFreeze(sampleCart());
  const item = deepFreeze({ pizzaId: "veggie", size: "S", extras: ["olives", "cheese"], qty: 2 });

  assert.doesNotThrow(() => addItem(cart, item));
  assert.equal(addItem(cart, item).items.length, 3);
  assert.doesNotThrow(() => removeItem(cart, 0));
  assert.doesNotThrow(() => setQty(cart, 0, 5));
  assert.equal(setQty(cart, 0, 5).items[0].qty, 5);
  assert.doesNotThrow(() => setMode(cart, "pickup"));
  assert.equal(setMode(cart, "pickup").mode, "pickup");
  assert.equal(itemCount(cart), 3);

  const merged = addItem(cart, deepFreeze({ pizzaId: "margherita", size: "M", extras: ["cheese"], qty: 1 }));
  assert.equal(merged.items[0].qty, 3);
  assert.deepEqual(cart, sampleCart());
});

// formatCents

test("formatCents formats the spec values", () => {
  assert.equal(formatCents(2900), "29.00 €");
  assert.equal(formatCents(0), "0.00 €");
  assert.equal(formatCents(5), "0.05 €");
  assert.equal(formatCents(100000), "1000.00 €");
  assert.equal(formatCents(-250), "-2.50 €");
});

test("formatCents rounds non-integers and pads cents", () => {
  assert.equal(formatCents(99), "0.99 €");
  assert.equal(formatCents(100), "1.00 €");
  assert.equal(formatCents(101), "1.01 €");
  assert.equal(formatCents(2500), "25.00 €");
  assert.equal(formatCents(2900.4), "29.00 €");
  assert.equal(formatCents(2900.5), "29.01 €");
  assert.equal(formatCents(-5), "-0.05 €");
  assert.equal(formatCents(123456), "1234.56 €");
});

// REDO (judge follow-up): qty edge cases, storage failures, formatCents guards

test("REDO addItem: qty 0 and -5 clamp to 1, 2.9 truncates to 2, '3' and NaN fall back to 1", () => {
  const base = emptyCart();
  const item = (qty) => ({ pizzaId: "margherita", size: "M", extras: [], qty });
  assert.equal(addItem(base, item(0)).items[0].qty, 1);
  assert.equal(addItem(base, item(-5)).items[0].qty, 1);
  assert.equal(addItem(base, item(2.9)).items[0].qty, 2);
  assert.equal(addItem(base, item("3")).items[0].qty, 1);
  assert.equal(addItem(base, item(NaN)).items[0].qty, 1);
  assert.equal(addItem(base, item(undefined)).items[0].qty, 1);
});

test("REDO setQty: exactly 20 is kept and 2.7 truncates to 2", () => {
  const start = addItem(emptyCart(), { pizzaId: "margherita", size: "M", extras: [], qty: 3 });
  assert.equal(setQty(start, 0, 20).items[0].qty, 20);
  assert.equal(setQty(start, 0, 2.7).items[0].qty, 2);
});

test("REDO addItem merge: 19 + 1 = 20 (and 19 + 2 caps at 20)", () => {
  let cart = addItem(emptyCart(), { pizzaId: "pepperoni", size: "L", extras: ["cheese"], qty: 19 });
  cart = addItem(cart, { pizzaId: "pepperoni", size: "L", extras: ["cheese"], qty: 1 });
  assert.equal(cart.items.length, 1);
  assert.equal(cart.items[0].qty, 20);

  let cart2 = addItem(emptyCart(), { pizzaId: "pepperoni", size: "L", extras: [], qty: 19 });
  cart2 = addItem(cart2, { pizzaId: "pepperoni", size: "L", extras: [], qty: 2 });
  assert.equal(cart2.items[0].qty, 20);
});

test("REDO formatCents: NaN, undefined and null all render as 0.00 €", () => {
  assert.equal(formatCents(NaN), "0.00 €");
  assert.equal(formatCents(undefined), "0.00 €");
  assert.equal(formatCents(null), "0.00 €");
});

test("REDO storage failures: throwing storage never breaks load/save/clear", () => {
  const throwing = {
    getItem() {
      throw new Error("denied");
    },
    setItem() {
      throw new Error("denied");
    },
    removeItem() {
      throw new Error("denied");
    },
  };
  assert.deepEqual(loadCart(throwing), emptyCart());
  const cart = sampleCart();
  assert.deepEqual(saveCart(cart, throwing), cart);
  assert.doesNotThrow(() => clearCart(throwing));
});

test("REDO loadCart: non-string storage values fall back to an empty cart", () => {
  for (const value of [42, true, {}, [], undefined]) {
    const storage = {
      getItem() {
        return value;
      },
      setItem() {},
      removeItem() {},
    };
    assert.deepEqual(loadCart(storage), emptyCart(), `value: ${String(value)}`);
  }
});
