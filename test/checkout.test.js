import { test } from "node:test";
import assert from "node:assert/strict";
import { validateCustomer, buildOrderPayload } from "../public/js/checkout-logic.js";

const NAME_ERROR = "Name must be 2 to 60 characters";
const PHONE_ERROR = "Phone must have 7 to 15 digits";
const ADDRESS_ERROR = "Address must be 5 to 200 characters";
const PAYMENT_ERROR = "Payment must be cash or card";
const MODE_ERROR = "Mode must be delivery or pickup";

function validDeliveryForm(overrides = {}) {
  return {
    name: "Ana Pop",
    phone: "+40 712 345 678",
    address: "Str. Lunga 5, Brasov",
    payment: "cash",
    ...overrides,
  };
}

function validCart(overrides = {}) {
  return {
    mode: "delivery",
    items: [
      { pizzaId: "pepperoni", size: "L", extras: ["cheese"], qty: 2 },
      { pizzaId: "margherita", size: "M", extras: [], qty: 1 },
    ],
    ...overrides,
  };
}

// ---------- validateCustomer: happy paths ----------

test("validateCustomer: valid delivery form is ok with empty errors", () => {
  const result = validateCustomer(validDeliveryForm(), "delivery");
  assert.deepEqual(result, { ok: true, errors: {} });
});

test("validateCustomer: valid pickup form with address is ok", () => {
  const result = validateCustomer(validDeliveryForm(), "pickup");
  assert.deepEqual(result, { ok: true, errors: {} });
});

// ---------- validateCustomer: name ----------

test("validateCustomer: name of 1 character is rejected", () => {
  const result = validateCustomer(validDeliveryForm({ name: "A" }), "delivery");
  assert.equal(result.ok, false);
  assert.equal(result.errors.name, NAME_ERROR);
});

test("validateCustomer: name of 2 characters is accepted (lower boundary)", () => {
  const result = validateCustomer(validDeliveryForm({ name: "Al" }), "delivery");
  assert.equal(result.errors.name, undefined);
  assert.equal(result.ok, true);
});

test("validateCustomer: name of 60 characters is accepted (upper boundary)", () => {
  const result = validateCustomer(validDeliveryForm({ name: "a".repeat(60) }), "delivery");
  assert.equal(result.errors.name, undefined);
  assert.equal(result.ok, true);
});

test("validateCustomer: name of 61 characters is rejected", () => {
  const result = validateCustomer(validDeliveryForm({ name: "a".repeat(61) }), "delivery");
  assert.equal(result.ok, false);
  assert.equal(result.errors.name, NAME_ERROR);
});

test("validateCustomer: whitespace-only name is rejected", () => {
  const result = validateCustomer(validDeliveryForm({ name: "   " }), "delivery");
  assert.equal(result.ok, false);
  assert.equal(result.errors.name, NAME_ERROR);
});

test("validateCustomer: name is trimmed before measuring length", () => {
  // raw length is 6 including spaces, trimmed length is 2 -> valid
  const okResult = validateCustomer(validDeliveryForm({ name: "  Al  " }), "delivery");
  assert.equal(okResult.errors.name, undefined);
  assert.equal(okResult.ok, true);

  // raw length is 4 including spaces, trimmed length is 1 -> invalid
  const badResult = validateCustomer(validDeliveryForm({ name: "  A " }), "delivery");
  assert.equal(badResult.errors.name, NAME_ERROR);

  // 61 non-space chars plus surrounding spaces -> invalid after trim
  const longResult = validateCustomer(validDeliveryForm({ name: ` ${"a".repeat(61)} ` }), "delivery");
  assert.equal(longResult.errors.name, NAME_ERROR);
});

test("validateCustomer: missing or non-string name is treated as empty", () => {
  for (const name of [undefined, null, 42, {}, [], true]) {
    const result = validateCustomer(validDeliveryForm({ name }), "delivery");
    assert.equal(result.errors.name, NAME_ERROR, `name=${String(name)}`);
  }
  const missing = validateCustomer({ phone: "0712345678", address: "Str. Lunga 5", payment: "cash" }, "delivery");
  assert.equal(missing.errors.name, NAME_ERROR);
});

// ---------- validateCustomer: phone ----------

test("validateCustomer: plain phone without spaces is accepted", () => {
  const result = validateCustomer(validDeliveryForm({ phone: "0712345678" }), "delivery");
  assert.equal(result.errors.phone, undefined);
  assert.equal(result.ok, true);
});

test("validateCustomer: phone with spaces is accepted", () => {
  const result = validateCustomer(validDeliveryForm({ phone: "+40 712 345 678" }), "delivery");
  assert.equal(result.errors.phone, undefined);
  assert.equal(result.ok, true);
});

test("validateCustomer: phone with + prefix is accepted", () => {
  const result = validateCustomer(validDeliveryForm({ phone: "+40712345678" }), "delivery");
  assert.equal(result.errors.phone, undefined);
  assert.equal(result.ok, true);
});

test("validateCustomer: phone with exactly 7 digits is accepted (lower boundary)", () => {
  assert.equal(validateCustomer(validDeliveryForm({ phone: "1234567" }), "delivery").ok, true);
  assert.equal(validateCustomer(validDeliveryForm({ phone: "123 4567" }), "delivery").ok, true);
});

test("validateCustomer: phone with exactly 15 digits is accepted (upper boundary)", () => {
  const result = validateCustomer(validDeliveryForm({ phone: "123456789012345" }), "delivery");
  assert.equal(result.errors.phone, undefined);
  assert.equal(result.ok, true);
});

test("validateCustomer: phone with 6 digits is rejected", () => {
  const short = validateCustomer(validDeliveryForm({ phone: "123456" }), "delivery");
  assert.equal(short.ok, false);
  assert.equal(short.errors.phone, PHONE_ERROR);

  // 6 digits but 7 characters total (space) passes the regex, fails digit count
  const spaced = validateCustomer(validDeliveryForm({ phone: "123 456" }), "delivery");
  assert.equal(spaced.errors.phone, PHONE_ERROR);
});

test("validateCustomer: phone with 16 digits is rejected", () => {
  const result = validateCustomer(validDeliveryForm({ phone: "1234567890123456" }), "delivery");
  assert.equal(result.ok, false);
  assert.equal(result.errors.phone, PHONE_ERROR);
});

test("validateCustomer: phone with letters is rejected", () => {
  const result = validateCustomer(validDeliveryForm({ phone: "0712abc678" }), "delivery");
  assert.equal(result.ok, false);
  assert.equal(result.errors.phone, PHONE_ERROR);
});

test("validateCustomer: phone with other invalid characters is rejected", () => {
  for (const phone of ["0712-345678", "(071) 234 5678", "+40+712345678", "0712.345.678"]) {
    const result = validateCustomer(validDeliveryForm({ phone }), "delivery");
    assert.equal(result.errors.phone, PHONE_ERROR, `phone=${phone}`);
  }
});

test("validateCustomer: too short phone string is rejected", () => {
  for (const phone of ["", "1", "12345", "  "]) {
    const result = validateCustomer(validDeliveryForm({ phone }), "delivery");
    assert.equal(result.errors.phone, PHONE_ERROR, `phone=${JSON.stringify(phone)}`);
  }
});

test("validateCustomer: phone is trimmed before matching", () => {
  const result = validateCustomer(validDeliveryForm({ phone: "  0712345678  " }), "delivery");
  assert.equal(result.errors.phone, undefined);
  assert.equal(result.ok, true);
});

test("validateCustomer: missing or non-string phone is treated as empty", () => {
  for (const phone of [undefined, null, 712345678, {}]) {
    const result = validateCustomer(validDeliveryForm({ phone }), "delivery");
    assert.equal(result.errors.phone, PHONE_ERROR, `phone=${String(phone)}`);
  }
});

// ---------- validateCustomer: address ----------

test("validateCustomer: delivery with missing address is rejected", () => {
  for (const address of ["", undefined, null, "   ", 123]) {
    const result = validateCustomer(validDeliveryForm({ address }), "delivery");
    assert.equal(result.errors.address, ADDRESS_ERROR, `address=${String(address)}`);
    assert.equal(result.ok, false);
  }
});

test("validateCustomer: delivery address of 4 characters is rejected", () => {
  const result = validateCustomer(validDeliveryForm({ address: "abcd" }), "delivery");
  assert.equal(result.errors.address, ADDRESS_ERROR);
});

test("validateCustomer: delivery address of 5 characters is accepted (lower boundary)", () => {
  const result = validateCustomer(validDeliveryForm({ address: "abcde" }), "delivery");
  assert.equal(result.errors.address, undefined);
  assert.equal(result.ok, true);
});

test("validateCustomer: delivery address of 200 characters is accepted (upper boundary)", () => {
  const result = validateCustomer(validDeliveryForm({ address: "a".repeat(200) }), "delivery");
  assert.equal(result.errors.address, undefined);
  assert.equal(result.ok, true);
});

test("validateCustomer: delivery address of 201 characters is rejected", () => {
  const result = validateCustomer(validDeliveryForm({ address: "a".repeat(201) }), "delivery");
  assert.equal(result.errors.address, ADDRESS_ERROR);
});

test("validateCustomer: delivery address is trimmed before measuring length", () => {
  assert.equal(validateCustomer(validDeliveryForm({ address: "  abcde  " }), "delivery").ok, true);
  assert.equal(
    validateCustomer(validDeliveryForm({ address: "  abcd  " }), "delivery").errors.address,
    ADDRESS_ERROR
  );
});

test("validateCustomer: pickup never errors on address (empty, missing, or invalid)", () => {
  for (const address of ["", undefined, null, "ab", "a".repeat(201), 123, {}]) {
    const result = validateCustomer(validDeliveryForm({ address }), "pickup");
    assert.equal(result.errors.address, undefined, `address=${String(address)}`);
    assert.equal(result.ok, true, `address=${String(address)}`);
  }
});

// ---------- validateCustomer: payment ----------

test("validateCustomer: payment cash is accepted", () => {
  const result = validateCustomer(validDeliveryForm({ payment: "cash" }), "delivery");
  assert.equal(result.errors.payment, undefined);
  assert.equal(result.ok, true);
});

test("validateCustomer: payment card is accepted", () => {
  const result = validateCustomer(validDeliveryForm({ payment: "card" }), "delivery");
  assert.equal(result.errors.payment, undefined);
  assert.equal(result.ok, true);
});

test("validateCustomer: missing or other payment values are rejected", () => {
  for (const payment of ["", undefined, null, "bitcoin", "CASH", "Card", 42, {}]) {
    const result = validateCustomer(validDeliveryForm({ payment }), "delivery");
    assert.equal(result.errors.payment, PAYMENT_ERROR, `payment=${String(payment)}`);
    assert.equal(result.ok, false);
  }
});

// ---------- validateCustomer: mode ----------

test("validateCustomer: invalid mode adds errors.mode", () => {
  for (const mode of ["drone", "", undefined, null, "DELIVERY", "Delivery", 42]) {
    const result = validateCustomer(validDeliveryForm(), mode);
    assert.equal(result.errors.mode, MODE_ERROR, `mode=${String(mode)}`);
    assert.equal(result.ok, false);
  }
});

test("validateCustomer: invalid mode does not add an address error", () => {
  const result = validateCustomer(validDeliveryForm({ address: "" }), "drone");
  assert.equal(result.errors.mode, MODE_ERROR);
  assert.equal(result.errors.address, undefined);
});

test("validateCustomer: delivery and pickup modes themselves are ok", () => {
  assert.equal(validateCustomer(validDeliveryForm(), "delivery").errors.mode, undefined);
  assert.equal(validateCustomer(validDeliveryForm({ address: "" }), "pickup").errors.mode, undefined);
});

// ---------- validateCustomer: multiple errors / robustness ----------

test("validateCustomer: multiple simultaneous errors are all present", () => {
  const result = validateCustomer(
    { name: "", phone: "bad", address: "", payment: "nope" },
    "delivery"
  );
  assert.equal(result.ok, false);
  assert.deepEqual(result.errors, {
    name: NAME_ERROR,
    phone: PHONE_ERROR,
    address: ADDRESS_ERROR,
    payment: PAYMENT_ERROR,
  });
});

test("validateCustomer: multiple errors with invalid mode include mode but not address", () => {
  const result = validateCustomer(
    { name: "A", phone: "123", address: "", payment: "" },
    "rocket"
  );
  assert.equal(result.ok, false);
  assert.deepEqual(result.errors, {
    name: NAME_ERROR,
    phone: PHONE_ERROR,
    payment: PAYMENT_ERROR,
    mode: MODE_ERROR,
  });
});

test("validateCustomer: missing form object yields field errors without throwing", () => {
  for (const form of [undefined, null, {}]) {
    const result = validateCustomer(form, "delivery");
    assert.equal(result.ok, false);
    assert.equal(result.errors.name, NAME_ERROR);
    assert.equal(result.errors.phone, PHONE_ERROR);
    assert.equal(result.errors.address, ADDRESS_ERROR);
    assert.equal(result.errors.payment, PAYMENT_ERROR);
  }
});

test("validateCustomer: does not mutate the form argument", () => {
  const form = validDeliveryForm({ name: "  Ana Pop  ", phone: "  0712345678 " });
  const snapshot = JSON.parse(JSON.stringify(form));
  validateCustomer(form, "delivery");
  assert.deepEqual(form, snapshot);
});

// ---------- buildOrderPayload ----------

test("buildOrderPayload: delivery trims fields and includes payment, mode, and items", () => {
  const cart = validCart();
  const payload = buildOrderPayload(cart, {
    name: "  Ana Pop  ",
    phone: "  +40 712 345 678 ",
    address: "  Str. Lunga 5, Brasov  ",
    payment: "cash",
  });
  assert.deepEqual(payload, {
    customer: {
      name: "Ana Pop",
      phone: "+40 712 345 678",
      address: "Str. Lunga 5, Brasov",
    },
    mode: "delivery",
    payment: "cash",
    items: [
      { pizzaId: "pepperoni", size: "L", extras: ["cheese"], qty: 2 },
      { pizzaId: "margherita", size: "M", extras: [], qty: 1 },
    ],
  });
});

test("buildOrderPayload: pickup address is null even when an address was supplied", () => {
  const payload = buildOrderPayload(validCart({ mode: "pickup" }), {
    name: " Ana Pop ",
    phone: " 0712345678",
    address: "Str. Lunga 5, Brasov",
    payment: "card",
  });
  assert.equal(payload.mode, "pickup");
  assert.equal(payload.customer.address, null);
  assert.equal(payload.customer.name, "Ana Pop");
  assert.equal(payload.customer.phone, "0712345678");
  assert.equal(payload.payment, "card");
});

test("buildOrderPayload: payment is passed through (cash and card)", () => {
  assert.equal(buildOrderPayload(validCart(), validDeliveryForm({ payment: "cash" })).payment, "cash");
  assert.equal(buildOrderPayload(validCart(), validDeliveryForm({ payment: "card" })).payment, "card");
});

test("buildOrderPayload: items are deep-copied from the cart", () => {
  const cart = validCart();
  const payload = buildOrderPayload(cart, validDeliveryForm());

  assert.notEqual(payload.items, cart.items);
  assert.notEqual(payload.items[0], cart.items[0]);
  assert.notEqual(payload.items[0].extras, cart.items[0].extras);
  assert.notEqual(payload.items[1].extras, cart.items[1].extras);

  // Mutating the payload must not affect the cart.
  payload.items[0].qty = 99;
  payload.items[0].pizzaId = "hawaiian";
  payload.items[0].extras.push("ham");
  payload.items.push({ pizzaId: "veggie", size: "S", extras: [], qty: 1 });
  assert.equal(cart.items[0].qty, 2);
  assert.equal(cart.items[0].pizzaId, "pepperoni");
  assert.deepEqual(cart.items[0].extras, ["cheese"]);
  assert.equal(cart.items.length, 2);

  // Mutating the cart must not affect the payload.
  cart.items[0].qty = 7;
  cart.items[0].extras.push("olives");
  cart.items[1].size = "L";
  assert.equal(payload.items[0].qty, 99);
  assert.deepEqual(payload.items[0].extras, ["cheese", "ham"]);
  assert.equal(payload.items[1].size, "M");
});

test("buildOrderPayload: inputs are not mutated", () => {
  const cart = validCart();
  const form = {
    name: "  Ana Pop ",
    phone: " 0712345678 ",
    address: " Str. Lunga 5 ",
    payment: "cash",
  };
  const cartSnapshot = JSON.parse(JSON.stringify(cart));
  const formSnapshot = JSON.parse(JSON.stringify(form));
  buildOrderPayload(cart, form);
  assert.deepEqual(cart, cartSnapshot);
  assert.deepEqual(form, formSnapshot);
});

test("buildOrderPayload: invalid cart mode defaults to delivery", () => {
  for (const mode of ["rocket", "", undefined, null, "DELIVERY", 42]) {
    const payload = buildOrderPayload(validCart({ mode }), validDeliveryForm());
    assert.equal(payload.mode, "delivery", `mode=${String(mode)}`);
    // Delivery default means the (trimmed) address is kept, not nulled.
    assert.equal(payload.customer.address, "Str. Lunga 5, Brasov");
  }
});

test("buildOrderPayload: missing items defaults to an empty array", () => {
  assert.deepEqual(buildOrderPayload({ mode: "delivery" }, validDeliveryForm()).items, []);
  assert.deepEqual(buildOrderPayload({ mode: "pickup", items: undefined }, validDeliveryForm()).items, []);
  assert.deepEqual(buildOrderPayload({}, validDeliveryForm()).items, []);
  assert.deepEqual(buildOrderPayload(null, validDeliveryForm()).items, []);
  assert.deepEqual(buildOrderPayload(undefined, validDeliveryForm()).items, []);
});

test("buildOrderPayload: pickup mode is preserved exactly", () => {
  const payload = buildOrderPayload(validCart({ mode: "pickup" }), validDeliveryForm());
  assert.equal(payload.mode, "pickup");
  assert.equal(payload.customer.address, null);
});

test("buildOrderPayload: missing or non-string form fields become empty strings", () => {
  const delivery = buildOrderPayload(validCart(), { name: 42, phone: null, payment: "card" });
  assert.equal(delivery.customer.name, "");
  assert.equal(delivery.customer.phone, "");
  assert.equal(delivery.customer.address, "");
  assert.equal(delivery.payment, "card");

  const pickup = buildOrderPayload(validCart({ mode: "pickup" }), {});
  assert.equal(pickup.customer.name, "");
  assert.equal(pickup.customer.phone, "");
  assert.equal(pickup.customer.address, null);
});

test("buildOrderPayload: payload from a valid form validates via validateCustomer rules indirectly", () => {
  // Build a payload, then check its customer fields against the same rules.
  const payload = buildOrderPayload(validCart(), validDeliveryForm({ name: " Bo ", address: " abcde " }));
  assert.equal(payload.customer.name, "Bo");
  assert.equal(payload.customer.address, "abcde");
  const result = validateCustomer(
    { name: payload.customer.name, phone: payload.customer.phone, address: payload.customer.address, payment: payload.payment },
    payload.mode
  );
  assert.deepEqual(result, { ok: true, errors: {} });
});

test("buildOrderPayload: whitelists only pizzaId, size, extras, qty from each item", () => {
  const cart = {
    mode: "delivery",
    items: [
      {
        pizzaId: "pepperoni",
        size: "L",
        extras: ["cheese"],
        qty: 2,
        name: "Pepperoni",
        basePriceCents: 1000,
        randomField: "should be dropped",
      },
    ],
  };
  const payload = buildOrderPayload(cart, validDeliveryForm());
  assert.equal(payload.items.length, 1);
  assert.deepEqual(Object.keys(payload.items[0]).sort(), ["extras", "pizzaId", "qty", "size"]);
  assert.equal(payload.items[0].pizzaId, "pepperoni");
  assert.equal(payload.items[0].size, "L");
  assert.deepEqual(payload.items[0].extras, ["cheese"]);
  assert.equal(payload.items[0].qty, 2);
  assert.equal(payload.items[0].name, undefined);
  assert.equal(payload.items[0].basePriceCents, undefined);
  assert.equal(payload.items[0].randomField, undefined);
});

test("buildOrderPayload: drops non-object items (null, strings, numbers)", () => {
  const cart = {
    mode: "delivery",
    items: [
      { pizzaId: "margherita", size: "M", extras: [], qty: 1 },
      null,
      "not an object",
      42,
      { pizzaId: "pepperoni", size: "L", extras: ["cheese"], qty: 2 },
      undefined,
      [],
    ],
  };
  const payload = buildOrderPayload(cart, validDeliveryForm());
  assert.equal(payload.items.length, 2);
  assert.equal(payload.items[0].pizzaId, "margherita");
  assert.equal(payload.items[1].pizzaId, "pepperoni");
});

test("buildOrderPayload: missing extras in an item becomes an empty array", () => {
  const cart = {
    mode: "delivery",
    items: [
      { pizzaId: "margherita", size: "M", qty: 1 },
      { pizzaId: "pepperoni", size: "L", extras: null, qty: 2 },
      { pizzaId: "veggie", size: "S", extras: "not an array", qty: 1 },
    ],
  };
  const payload = buildOrderPayload(cart, validDeliveryForm());
  assert.equal(payload.items.length, 3);
  assert.deepEqual(payload.items[0].extras, []);
  assert.deepEqual(payload.items[1].extras, []);
  assert.deepEqual(payload.items[2].extras, []);
});

test("validateCustomer: returns specific error messages for each field", () => {
  const result = validateCustomer(
    { name: "A", phone: "123", address: "abc", payment: "nope" },
    "delivery"
  );
  assert.equal(result.errors.name, "Name must be 2 to 60 characters");
  assert.equal(result.errors.phone, "Phone must have 7 to 15 digits");
  assert.equal(result.errors.address, "Address must be 5 to 200 characters");
  assert.equal(result.errors.payment, "Payment must be cash or card");
});

test("validateCustomer: mode error message", () => {
  const result = validateCustomer(validDeliveryForm(), "rocket");
  assert.equal(result.errors.mode, "Mode must be delivery or pickup");
});

test("buildOrderPayload: strips non-string entries from item.extras", () => {
  const cart = {
    mode: "delivery",
    items: [
      {
        pizzaId: "pepperoni",
        size: "L",
        extras: ["cheese", { id: "ham", evil: 1 }, 42, null, "olives"],
        qty: 1,
      },
    ],
  };
  const payload = buildOrderPayload(cart, validDeliveryForm());
  assert.deepEqual(payload.items[0].extras, ["cheese", "olives"]);
});
