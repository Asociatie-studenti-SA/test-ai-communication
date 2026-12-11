import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { STATUSES, FINAL, OrderError, createOrderStore } from "../server/orders.js";

const FIXED = "2026-12-11T18:00:00.000Z";
const fixedNow = () => new Date(FIXED);

function pricedFixture(overrides = {}) {
  return {
    lines: [
      {
        pizzaId: "pepperoni",
        name: "Pepperoni",
        size: "L",
        extras: ["cheese"],
        qty: 2,
        unitCents: 1450,
        lineCents: 2900,
      },
    ],
    subtotalCents: 2900,
    deliveryFeeCents: 0,
    totalCents: 2900,
    ...overrides,
  };
}

function deliveryCustomer(overrides = {}) {
  return {
    name: "Ana Pop",
    phone: "+40 712 345 678",
    address: "Str. Lunga 5, Brasov",
    ...overrides,
  };
}

function pickupCustomer(overrides = {}) {
  return {
    name: "Ben Ion",
    phone: "+40 722 111 222",
    address: "Somewhere 1",
    ...overrides,
  };
}

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pizzaswarm-orders-"));
  if (t && typeof t.after === "function") {
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  }
  return dir;
}

async function assertRejectsCode(promise, code) {
  await assert.rejects(promise, (err) => {
    assert.ok(err instanceof OrderError, `expected OrderError, got ${err}`);
    assert.ok(err instanceof Error);
    assert.equal(err.code, code);
    return true;
  });
}

async function createAtStage(store, mode, advances) {
  let order = await store.create({
    customer: mode === "pickup" ? pickupCustomer() : deliveryCustomer(),
    mode,
    payment: "cash",
    priced: pricedFixture(),
  });
  for (let i = 0; i < advances; i += 1) {
    order = await store.advance(order.id);
  }
  return order;
}

test("STATUSES and FINAL are exact", () => {
  assert.deepEqual(STATUSES, {
    delivery: ["RECEIVED", "PREPARING", "BAKING", "OUT_FOR_DELIVERY", "DELIVERED"],
    pickup: ["RECEIVED", "PREPARING", "BAKING", "READY_FOR_PICKUP", "PICKED_UP"],
  });
  assert.deepEqual(FINAL, ["DELIVERED", "PICKED_UP", "CANCELLED"]);
});

test("create delivery order: shape, id regex, eta, address, history, timestamps", async () => {
  const store = createOrderStore({ now: fixedNow });
  const priced = pricedFixture();
  const order = await store.create({
    customer: deliveryCustomer(),
    mode: "delivery",
    payment: "cash",
    priced,
  });

  assert.match(order.id, /^PZ-[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(order.createdAt, FIXED);
  assert.equal(order.updatedAt, FIXED);
  assert.equal(order.status, "RECEIVED");
  assert.deepEqual(order.history, [{ status: "RECEIVED", at: FIXED }]);
  assert.deepEqual(order.customer, {
    name: "Ana Pop",
    phone: "+40 712 345 678",
    address: "Str. Lunga 5, Brasov",
  });
  assert.equal(order.mode, "delivery");
  assert.equal(order.payment, "cash");
  assert.deepEqual(order.lines, priced.lines);
  assert.equal(order.subtotalCents, 2900);
  assert.equal(order.deliveryFeeCents, 0);
  assert.equal(order.totalCents, 2900);
  assert.equal(order.etaMinutes, 40);

  // Exact top-level shape (no extra/missing keys).
  assert.deepEqual(Object.keys(order).sort(), [
    "createdAt",
    "customer",
    "deliveryFeeCents",
    "etaMinutes",
    "history",
    "id",
    "lines",
    "mode",
    "payment",
    "status",
    "subtotalCents",
    "totalCents",
    "updatedAt",
  ]);

  assert.deepEqual(store.get(order.id), order);
});

test("create pickup order: eta 20 and address forced to null even if supplied", async () => {
  const store = createOrderStore({ now: fixedNow });
  const order = await store.create({
    customer: pickupCustomer(),
    mode: "pickup",
    payment: "card",
    priced: pricedFixture({ deliveryFeeCents: 0, totalCents: 2900 }),
  });
  assert.equal(order.etaMinutes, 20);
  assert.equal(order.customer.address, null);
  assert.equal(order.customer.name, "Ben Ion");
  assert.equal(order.customer.phone, "+40 722 111 222");
  assert.equal(order.mode, "pickup");
  assert.equal(order.payment, "card");
});

test("stored order is not corrupted by later mutation of priced / customer input", async () => {
  const store = createOrderStore({ now: fixedNow });
  const priced = pricedFixture();
  const customer = deliveryCustomer();
  const order = await store.create({ customer, mode: "delivery", payment: "cash", priced });

  priced.lines[0].qty = 99;
  priced.lines[0].extras.push("ham");
  priced.totalCents = 1;
  customer.name = "Mallory";
  customer.address = "Elsewhere 9";

  const stored = store.get(order.id);
  assert.equal(stored.lines[0].qty, 2);
  assert.deepEqual(stored.lines[0].extras, ["cheese"]);
  assert.equal(stored.totalCents, 2900);
  assert.equal(stored.customer.name, "Ana Pop");
  assert.equal(stored.customer.address, "Str. Lunga 5, Brasov");
});

test("full advance flow for delivery to DELIVERED, with history and updatedAt", async () => {
  let current = FIXED;
  const store = createOrderStore({ now: () => new Date(current) });
  let order = await store.create({
    customer: deliveryCustomer(),
    mode: "delivery",
    payment: "cash",
    priced: pricedFixture(),
  });

  const expected = ["PREPARING", "BAKING", "OUT_FOR_DELIVERY", "DELIVERED"];
  const times = [
    "2026-12-11T18:05:00.000Z",
    "2026-12-11T18:12:00.000Z",
    "2026-12-11T18:20:00.000Z",
    "2026-12-11T18:35:00.000Z",
  ];
  for (let i = 0; i < expected.length; i += 1) {
    current = times[i];
    order = await store.advance(order.id);
    assert.equal(order.status, expected[i]);
    assert.equal(order.updatedAt, times[i]);
    assert.equal(order.createdAt, FIXED);
    assert.equal(order.history.length, i + 2);
    assert.deepEqual(order.history[order.history.length - 1], {
      status: expected[i],
      at: times[i],
    });
  }
  assert.deepEqual(
    order.history.map((h) => h.status),
    STATUSES.delivery,
  );
  assert.deepEqual(store.get(order.id), order);
});

test("full advance flow for pickup to PICKED_UP", async () => {
  const store = createOrderStore({ now: fixedNow });
  let order = await createAtStage(store, "pickup", 0);
  const seen = [order.status];
  while (!FINAL.includes(order.status)) {
    order = await store.advance(order.id);
    seen.push(order.status);
  }
  assert.deepEqual(seen, STATUSES.pickup);
  assert.equal(order.status, "PICKED_UP");
  assert.equal(store.get(order.id).history.length, STATUSES.pickup.length);
});

test("advance on final throws FINAL_STATUS (DELIVERED, PICKED_UP, CANCELLED)", async () => {
  const store = createOrderStore({ now: fixedNow });

  const delivered = await createAtStage(store, "delivery", 4);
  assert.equal(delivered.status, "DELIVERED");
  await assertRejectsCode(store.advance(delivered.id), "FINAL_STATUS");

  const pickedUp = await createAtStage(store, "pickup", 4);
  assert.equal(pickedUp.status, "PICKED_UP");
  await assertRejectsCode(store.advance(pickedUp.id), "FINAL_STATUS");

  const cancelled = await createAtStage(store, "delivery", 0);
  const cancelledOrder = await store.cancel(cancelled.id);
  assert.equal(cancelledOrder.status, "CANCELLED");
  await assertRejectsCode(store.advance(cancelled.id), "FINAL_STATUS");
});

test("get unknown returns null; advance/cancel unknown throw NOT_FOUND", async () => {
  const store = createOrderStore({ now: fixedNow });
  assert.equal(store.get("PZ-XXXXXX"), null);
  assert.equal(store.get("nope"), null);
  await assertRejectsCode(store.advance("PZ-XXXXXX"), "NOT_FOUND");
  await assertRejectsCode(store.cancel("PZ-XXXXXX"), "NOT_FOUND");
  // Queue must keep working after rejections.
  const order = await store.create({
    customer: deliveryCustomer(),
    mode: "delivery",
    payment: "cash",
    priced: pricedFixture(),
  });
  assert.equal(store.get(order.id).id, order.id);
});

test("cancel from RECEIVED and PREPARING succeeds", async () => {
  const store = createOrderStore({ now: fixedNow });

  const fromReceived = await createAtStage(store, "delivery", 0);
  const cancelled1 = await store.cancel(fromReceived.id);
  assert.equal(cancelled1.status, "CANCELLED");
  assert.deepEqual(cancelled1.history, [
    { status: "RECEIVED", at: FIXED },
    { status: "CANCELLED", at: FIXED },
  ]);
  assert.equal(cancelled1.updatedAt, FIXED);
  assert.equal(store.get(fromReceived.id).status, "CANCELLED");

  const fromPreparing = await createAtStage(store, "pickup", 1);
  assert.equal(fromPreparing.status, "PREPARING");
  const cancelled2 = await store.cancel(fromPreparing.id);
  assert.equal(cancelled2.status, "CANCELLED");
  assert.deepEqual(
    cancelled2.history.map((h) => h.status),
    ["RECEIVED", "PREPARING", "CANCELLED"],
  );
});

test("cancel from BAKING and later throws CANNOT_CANCEL; cancel on final throws CANNOT_CANCEL", async () => {
  const store = createOrderStore({ now: fixedNow });

  const baking = await createAtStage(store, "delivery", 2);
  assert.equal(baking.status, "BAKING");
  await assertRejectsCode(store.cancel(baking.id), "CANNOT_CANCEL");
  assert.equal(store.get(baking.id).status, "BAKING");

  const outForDelivery = await createAtStage(store, "delivery", 3);
  assert.equal(outForDelivery.status, "OUT_FOR_DELIVERY");
  await assertRejectsCode(store.cancel(outForDelivery.id), "CANNOT_CANCEL");

  const ready = await createAtStage(store, "pickup", 3);
  assert.equal(ready.status, "READY_FOR_PICKUP");
  await assertRejectsCode(store.cancel(ready.id), "CANNOT_CANCEL");

  // Per the orchestrator decision: cancel of a final order is CANNOT_CANCEL,
  // not FINAL_STATUS (FINAL_STATUS is only for advance-on-final).
  const delivered = await createAtStage(store, "delivery", 4);
  await assertRejectsCode(store.cancel(delivered.id), "CANNOT_CANCEL");

  const pickedUp = await createAtStage(store, "pickup", 4);
  await assertRejectsCode(store.cancel(pickedUp.id), "CANNOT_CANCEL");

  const cancelled = await createAtStage(store, "delivery", 0);
  await store.cancel(cancelled.id);
  await assertRejectsCode(store.cancel(cancelled.id), "CANNOT_CANCEL");
});

test("list is newest first (createdAt desc, later insertion wins ties) and filters by status", async () => {
  let current = "2026-12-11T18:00:00.000Z";
  const store = createOrderStore({ now: () => new Date(current) });

  const create = () =>
    store.create({
      customer: deliveryCustomer(),
      mode: "delivery",
      payment: "cash",
      priced: pricedFixture(),
    });

  current = "2026-12-11T18:00:00.000Z";
  const a = await create();
  current = "2026-12-11T18:05:00.000Z";
  const b = await create();
  // Same timestamp as b: later insertion must come first.
  const c = await create();
  current = "2026-12-11T18:10:00.000Z";
  const d = await create();

  assert.deepEqual(
    store.list().map((o) => o.id),
    [d.id, c.id, b.id, a.id],
  );
  assert.deepEqual(
    store.list({}).map((o) => o.id),
    [d.id, c.id, b.id, a.id],
  );

  await store.advance(b.id); // -> PREPARING
  assert.deepEqual(
    store.list({ status: "PREPARING" }).map((o) => o.id),
    [b.id],
  );
  assert.deepEqual(
    store.list({ status: "RECEIVED" }).map((o) => o.id),
    [d.id, c.id, a.id],
  );
  assert.deepEqual(store.list({ status: "DELIVERED" }), []);
});

test("now() may return a string or epoch number", async () => {
  const byString = createOrderStore({ now: () => FIXED });
  const o1 = await byString.create({
    customer: deliveryCustomer(),
    mode: "delivery",
    payment: "cash",
    priced: pricedFixture(),
  });
  assert.equal(o1.createdAt, FIXED);

  const epoch = Date.parse(FIXED);
  const byNumber = createOrderStore({ now: () => epoch });
  const o2 = await byNumber.create({
    customer: deliveryCustomer(),
    mode: "delivery",
    payment: "cash",
    priced: pricedFixture(),
  });
  assert.equal(o2.createdAt, FIXED);
  assert.equal(o2.updatedAt, FIXED);
});

test("memory-only store (file: null) works for create/advance/cancel/list", async () => {
  const store = createOrderStore({ file: null, now: fixedNow });
  const order = await store.create({
    customer: pickupCustomer(),
    mode: "pickup",
    payment: "card",
    priced: pricedFixture(),
  });
  assert.equal(store.list().length, 1);
  const advanced = await store.advance(order.id);
  assert.equal(advanced.status, "PREPARING");
  const cancelled = await store.cancel(order.id);
  assert.equal(cancelled.status, "CANCELLED");
  assert.equal(store.get(order.id).status, "CANCELLED");

  // Default options (no args object fields at all) also work.
  const defaultStore = createOrderStore();
  const o2 = await defaultStore.create({
    customer: deliveryCustomer(),
    mode: "delivery",
    payment: "cash",
    priced: pricedFixture(),
  });
  assert.match(o2.id, /^PZ-[A-HJ-NP-Z2-9]{6}$/);
  assert.ok(!Number.isNaN(Date.parse(o2.createdAt)));
});

test("persistence: reopening a new store on same file sees orders with advanced status/history", async (t) => {
  const dir = tmpDir(t);
  // Nested parent that does not exist yet: persist must create it.
  const file = path.join(dir, "nested", "orders.json");

  const store1 = createOrderStore({ file, now: fixedNow });
  assert.deepEqual(store1.list(), []);

  const created = await store1.create({
    customer: deliveryCustomer(),
    mode: "delivery",
    payment: "cash",
    priced: pricedFixture(),
  });
  await store1.create({
    customer: pickupCustomer(),
    mode: "pickup",
    payment: "card",
    priced: pricedFixture(),
  });
  const advanced = await store1.advance(created.id);
  assert.equal(advanced.status, "PREPARING");

  // On-disk format is a JSON array of orders, and no .tmp file is left behind.
  const onDisk = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.ok(Array.isArray(onDisk));
  assert.equal(onDisk.length, 2);
  assert.equal(fs.existsSync(`${file}.tmp`), false);

  const store2 = createOrderStore({ file, now: fixedNow });
  assert.equal(store2.list().length, 2);
  const reopened = store2.get(created.id);
  assert.deepEqual(reopened, advanced);
  assert.equal(reopened.status, "PREPARING");
  assert.deepEqual(reopened.history, [
    { status: "RECEIVED", at: FIXED },
    { status: "PREPARING", at: FIXED },
  ]);

  // The reopened store can keep advancing, and a third open sees that too.
  const advanced2 = await store2.advance(created.id);
  assert.equal(advanced2.status, "BAKING");
  const store3 = createOrderStore({ file, now: fixedNow });
  assert.equal(store3.get(created.id).status, "BAKING");
  assert.equal(store3.get(created.id).history.length, 3);
});

test("20 concurrent creates via Promise.all on a file store lose nothing; ids unique after reopen", async (t) => {
  const dir = tmpDir(t);
  const file = path.join(dir, "orders.json");
  const store = createOrderStore({ file, now: fixedNow });

  const created = await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      store.create({
        customer: deliveryCustomer({ name: `Customer ${i}` }),
        mode: i % 2 === 0 ? "delivery" : "pickup",
        payment: "cash",
        priced: pricedFixture(),
      }),
    ),
  );

  assert.equal(created.length, 20);
  const ids = created.map((o) => o.id);
  assert.equal(new Set(ids).size, 20);
  for (const id of ids) assert.match(id, /^PZ-[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(store.list().length, 20);
  assert.equal(fs.existsSync(`${file}.tmp`), false);

  const reopened = createOrderStore({ file, now: fixedNow });
  const all = reopened.list();
  assert.equal(all.length, 20);
  assert.equal(new Set(all.map((o) => o.id)).size, 20);
  assert.deepEqual(new Set(all.map((o) => o.id)), new Set(ids));
  for (const order of created) {
    assert.deepEqual(reopened.get(order.id), order);
  }
});

// --- S2b hardening ---------------------------------------------------------

function validStoredOrder(overrides = {}) {
  return {
    id: "PZ-AAAA11",
    createdAt: FIXED,
    updatedAt: FIXED,
    status: "RECEIVED",
    history: [{ status: "RECEIVED", at: FIXED }],
    customer: { name: "Ana Pop", phone: "0712345678", address: "Str. Lunga 5" },
    mode: "delivery",
    payment: "cash",
    lines: [],
    subtotalCents: 0,
    deliveryFeeCents: 250,
    totalCents: 250,
    etaMinutes: 40,
    ...overrides,
  };
}

test("S2b: corrupt orders file (bad JSON) throws Invalid orders file naming the path", (t) => {
  const dir = tmpDir(t);
  const file = path.join(dir, "orders.json");
  fs.writeFileSync(file, "{not json");
  assert.throws(
    () => createOrderStore({ file }),
    (err) => err instanceof Error && err.message === `Invalid orders file: ${file}`,
  );
});

test("S2b: loaded file must be an array of valid orders ([null], duplicates, mode/status, history, createdAt)", (t) => {
  const dir = tmpDir(t);
  const cases = [
    "[null]",
    JSON.stringify([{ id: "PZ-AAAA11", status: "RECEIVED" }]), // missing history
    JSON.stringify([validStoredOrder({ id: 42 })]),
    JSON.stringify([validStoredOrder({ status: "FLYING" })]),
    JSON.stringify([validStoredOrder({ mode: "boat" })]),
    JSON.stringify([validStoredOrder({ mode: "__proto__" })]),
    JSON.stringify([validStoredOrder({ mode: "delivery", status: "READY_FOR_PICKUP" })]),
    JSON.stringify([validStoredOrder({ createdAt: "" })]),
    JSON.stringify([validStoredOrder({ createdAt: 123 })]),
    JSON.stringify([validStoredOrder({ history: [null] })]),
    JSON.stringify([validStoredOrder({ history: [1] })]),
    JSON.stringify([validStoredOrder({ history: [{ status: "RECEIVED" }] })]),
    JSON.stringify([validStoredOrder({ id: "PZ-DUP111" }), validStoredOrder({ id: "PZ-DUP111" })]),
    JSON.stringify({ orders: [] }), // wrapper object is not an array
    "42",
  ];
  cases.forEach((content, i) => {
    const file = path.join(dir, `bad-${i}.json`);
    fs.writeFileSync(file, content);
    assert.throws(
      () => createOrderStore({ file }),
      (err) => err.message === `Invalid orders file: ${file}`,
      `case ${i}: ${content}`,
    );
  });
});

test("S2b: create() rejects unknown and non-string modes (boat, __proto__, array)", async (t) => {
  const dir = tmpDir(t);
  const store = createOrderStore({ now: fixedNow });
  for (const mode of ["boat", "__proto__", "constructor", undefined, ["pickup"], ["delivery"]]) {
    await assertRejectsCode(
      store.create({ customer: deliveryCustomer(), mode, payment: "cash", priced: pricedFixture() }),
      "BAD_MODE",
    );
  }
  assert.equal(store.list().length, 0);

  // Loaded order with unknown mode is rejected at load time.
  const file = path.join(dir, "orders.json");
  fs.writeFileSync(file, JSON.stringify([validStoredOrder({ id: "PZ-BOAT11", mode: "boat" })]));
  assert.throws(
    () => createOrderStore({ file, now: fixedNow }),
    (err) => err.message === `Invalid orders file: ${file}`,
  );
});

test("S2b: write failure rolls back create, removes .tmp, queue keeps working afterwards", async (t) => {
  const dir = tmpDir(t);
  const file = path.join(dir, "orders.json");
  const store = createOrderStore({ file, now: fixedNow });
  // Block the rename target: a directory where the file should go.
  fs.mkdirSync(file);
  const pending = store.create({
    customer: deliveryCustomer(),
    mode: "delivery",
    payment: "cash",
    priced: pricedFixture(),
  });
  // Synchronous read while write is in flight must not see an uncommitted order.
  assert.equal(store.list().length, 0);
  await assert.rejects(pending);
  assert.equal(store.list().length, 0, "failed create must not be visible to reads");
  assert.equal(fs.existsSync(`${file}.tmp`), false, ".tmp must be removed on failure");

  fs.rmdirSync(file);
  const order = await store.create({
    customer: deliveryCustomer(),
    mode: "delivery",
    payment: "cash",
    priced: pricedFixture(),
  });
  assert.equal(store.list().length, 1);
  assert.equal(createOrderStore({ file, now: fixedNow }).get(order.id).status, "RECEIVED");
});

test("S2b: write failure rolls back a transition; in-memory and disk keep the old status", async (t) => {
  const dir = tmpDir(t);
  const dataDir = path.join(dir, "data");
  const file = path.join(dataDir, "orders.json");
  const store = createOrderStore({ file, now: fixedNow });
  const order = await store.create({
    customer: deliveryCustomer(),
    mode: "delivery",
    payment: "cash",
    priced: pricedFixture(),
  });

  // Break persistence at rename target: replace file with a directory so disk stays intact.
  fs.rmSync(file, { force: true });
  fs.mkdirSync(file);
  const pendingAdv = store.advance(order.id);
  // In-flight read must still see RECEIVED before write settles.
  assert.equal(store.get(order.id).status, "RECEIVED");
  await assert.rejects(pendingAdv);
  assert.equal(fs.existsSync(`${file}.tmp`), false, ".tmp must be removed on transition failure");

  const seen = store.get(order.id);
  assert.equal(seen.status, "RECEIVED", "reads must not see the unpersisted transition");
  assert.equal(seen.history.length, 1);
  assert.equal(seen.updatedAt, order.updatedAt);

  // Restore persistence with a valid file snapshot and verify retry updates both memory and disk.
  fs.rmdirSync(file);
  fs.writeFileSync(file, JSON.stringify([order], null, 2));
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8"))[0].status, "RECEIVED");
  const advanced = await store.advance(order.id);
  assert.equal(advanced.status, "PREPARING");
  assert.equal(store.get(order.id).status, "PREPARING");
  assert.equal(store.get(order.id).history.length, 2);
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8"))[0].status, "PREPARING");
});

test("S2b: concurrent advance and cancel on one order resolve to exactly one transition order", async () => {
  const store = createOrderStore({ now: fixedNow });
  const first = await store.create({
    customer: deliveryCustomer(),
    mode: "delivery",
    payment: "cash",
    priced: pricedFixture(),
  });
  const [cancelResult, advanceResult] = await Promise.allSettled([
    store.cancel(first.id),
    store.advance(first.id),
  ]);
  assert.equal(cancelResult.status, "fulfilled");
  assert.equal(cancelResult.value.status, "CANCELLED");
  assert.equal(advanceResult.status, "rejected");
  assert.ok(advanceResult.reason instanceof OrderError);
  assert.equal(advanceResult.reason.code, "FINAL_STATUS");
  const finalFirst = store.get(first.id);
  assert.equal(finalFirst.status, "CANCELLED");
  assert.deepEqual(
    finalFirst.history.map((h) => h.status),
    ["RECEIVED", "CANCELLED"],
  );

  const second = await store.create({
    customer: deliveryCustomer(),
    mode: "delivery",
    payment: "cash",
    priced: pricedFixture(),
  });
  const [adv2, can2] = await Promise.allSettled([store.advance(second.id), store.cancel(second.id)]);
  assert.equal(adv2.status, "fulfilled");
  assert.equal(adv2.value.status, "PREPARING");
  assert.equal(can2.status, "fulfilled");
  assert.equal(can2.value.status, "CANCELLED");
  assert.deepEqual(
    store.get(second.id).history.map((h) => h.status),
    ["RECEIVED", "PREPARING", "CANCELLED"],
  );
});

test("S2b: returned and input objects cannot mutate stored state", async () => {
  const store = createOrderStore({ now: fixedNow });
  const customerInput = { name: { nested: "Ana" }, phone: "+40 712 345 678", address: "Str. Lunga 5" };
  const paymentInput = { method: "cash" };
  const created = await store.create({
    customer: customerInput,
    mode: "delivery",
    payment: paymentInput,
    priced: pricedFixture(),
  });
  customerInput.name.nested = "Evil";
  paymentInput.method = "HACK";

  created.status = "DELIVERED";
  created.customer.name = "Mallory";
  created.lines[0].qty = 99;
  created.history.push({ status: "HACKED", at: FIXED });

  const listed = store.list();
  listed[0].customer.phone = "000";
  listed[0].lines.push({ pizzaId: "evil" });

  const advanced = await store.advance(created.id);
  advanced.status = "CANCELLED";
  advanced.history.push({ status: "TAMPERED", at: FIXED });

  const cancelled = await store.cancel(created.id);
  cancelled.status = "RECEIVED";
  cancelled.history.length = 0;

  const fetched = store.get(created.id);
  assert.equal(fetched.status, "CANCELLED");
  assert.deepEqual(fetched.customer.name, { nested: "Ana" });
  assert.equal(fetched.customer.phone, "+40 712 345 678");
  assert.deepEqual(fetched.payment, { method: "cash" });
  assert.equal(fetched.lines.length, 1);
  assert.equal(fetched.lines[0].qty, 2);
  assert.equal(fetched.history.length, 3);
});

test("S2b: orders file is written with mode 0o600 and no .tmp remains", { skip: process.platform === "win32" }, async (t) => {
  const dir = tmpDir(t);
  const file = path.join(dir, "orders.json");
  const store = createOrderStore({ file, now: fixedNow });
  await store.create({ customer: deliveryCustomer(), mode: "delivery", payment: "cash", priced: pricedFixture() });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.existsSync(`${file}.tmp`), false);
});

test("S2b: reopen after cancel sees CANCELLED status and history from disk", async (t) => {
  const dir = tmpDir(t);
  const file = path.join(dir, "orders.json");
  const store = createOrderStore({ file, now: fixedNow });
  const order = await store.create({
    customer: pickupCustomer(),
    mode: "pickup",
    payment: "card",
    priced: pricedFixture(),
  });
  await store.cancel(order.id);

  const reopened = createOrderStore({ file, now: fixedNow });
  const seen = reopened.get(order.id);
  assert.equal(seen.status, "CANCELLED");
  assert.deepEqual(
    seen.history.map((h) => h.status),
    ["RECEIVED", "CANCELLED"],
  );
});
