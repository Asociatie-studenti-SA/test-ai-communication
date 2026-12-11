import { test } from "node:test";
import assert from "node:assert/strict";
import {
  openOrders,
  groupByStatus,
  nextStatus,
  canCancel,
  actionLabel,
} from "../public/js/kitchen-logic.js";

function order(id, mode, status, createdAt) {
  return { id, mode, status, createdAt };
}

// ---------------------------------------------------------------- openOrders

test("openOrders filters DELIVERED, PICKED_UP and CANCELLED, keeps everything else", () => {
  const orders = [
    order("a", "delivery", "RECEIVED", "2026-12-11T18:00:00.000Z"),
    order("b", "delivery", "DELIVERED", "2026-12-11T18:01:00.000Z"),
    order("c", "pickup", "PICKED_UP", "2026-12-11T18:02:00.000Z"),
    order("d", "delivery", "CANCELLED", "2026-12-11T18:03:00.000Z"),
    order("e", "pickup", "PREPARING", "2026-12-11T18:04:00.000Z"),
    order("f", "delivery", "BAKING", "2026-12-11T18:05:00.000Z"),
    order("g", "delivery", "OUT_FOR_DELIVERY", "2026-12-11T18:06:00.000Z"),
    order("h", "pickup", "READY_FOR_PICKUP", "2026-12-11T18:07:00.000Z"),
    order("i", "delivery", "SOME_UNKNOWN", "2026-12-11T18:08:00.000Z"),
  ];
  assert.deepEqual(
    openOrders(orders).map((o) => o.id),
    ["a", "e", "f", "g", "h", "i"],
  );
});

test("openOrders sorts oldest first from shuffled createdAt values", () => {
  const orders = [
    order("c", "delivery", "RECEIVED", "2026-12-11T18:10:00.000Z"),
    order("a", "delivery", "RECEIVED", "2026-12-11T18:00:00.000Z"),
    order("d", "pickup", "PREPARING", "2026-12-11T18:20:00.000Z"),
    order("b", "pickup", "RECEIVED", "2026-12-11T18:05:00.000Z"),
  ];
  assert.deepEqual(
    openOrders(orders).map((o) => o.id),
    ["a", "b", "c", "d"],
  );
});

test("openOrders keeps original relative order for equal timestamps", () => {
  const orders = [
    order("first", "delivery", "RECEIVED", "2026-12-11T18:00:00.000Z"),
    order("second", "pickup", "RECEIVED", "2026-12-11T18:00:00.000Z"),
    order("third", "delivery", "PREPARING", "2026-12-11T18:00:00.000Z"),
  ];
  assert.deepEqual(
    openOrders(orders).map((o) => o.id),
    ["first", "second", "third"],
  );
});

test("openOrders puts missing or unparseable createdAt after dated orders", () => {
  const orders = [
    order("undated-1", "delivery", "RECEIVED", undefined),
    order("dated-late", "delivery", "RECEIVED", "2026-12-11T18:10:00.000Z"),
    order("bad-date", "pickup", "RECEIVED", "not-a-date"),
    order("dated-early", "pickup", "RECEIVED", "2026-12-11T18:00:00.000Z"),
    { id: "undated-2", mode: "delivery", status: "PREPARING" },
  ];
  assert.deepEqual(
    openOrders(orders).map((o) => o.id),
    ["dated-early", "dated-late", "undated-1", "bad-date", "undated-2"],
  );
});

test("openOrders returns [] for non-array input", () => {
  assert.deepEqual(openOrders(null), []);
  assert.deepEqual(openOrders(undefined), []);
  assert.deepEqual(openOrders({}), []);
  assert.deepEqual(openOrders("orders"), []);
  assert.deepEqual(openOrders(42), []);
  assert.deepEqual(openOrders(), []);
});

test("openOrders drops null, non-object and status-less entries", () => {
  const orders = [
    null,
    undefined,
    42,
    "RECEIVED",
    [],
    { id: "no-status", mode: "delivery" },
    { id: "null-status", mode: "delivery", status: null },
    { id: "num-status", mode: "delivery", status: 5 },
    order("keep", "delivery", "RECEIVED", "2026-12-11T18:00:00.000Z"),
  ];
  assert.deepEqual(
    openOrders(orders).map((o) => o.id),
    ["keep"],
  );
});

test("openOrders does not mutate the input array or orders and returns a new array", () => {
  const orders = [
    order("c", "delivery", "RECEIVED", "2026-12-11T18:10:00.000Z"),
    order("a", "delivery", "DELIVERED", "2026-12-11T18:00:00.000Z"),
    order("b", "pickup", "RECEIVED", "2026-12-11T18:05:00.000Z"),
  ];
  const snapshot = JSON.parse(JSON.stringify(orders));
  const result = openOrders(orders);
  assert.notStrictEqual(result, orders);
  assert.deepEqual(orders, snapshot);
  assert.deepEqual(
    result.map((o) => o.id),
    ["b", "c"],
  );
});

// ------------------------------------------------------------- groupByStatus

test("groupByStatus groups both modes sharing RECEIVED, PREPARING and BAKING", () => {
  const orders = [
    order("d1", "delivery", "RECEIVED", "2026-12-11T18:00:00.000Z"),
    order("p1", "pickup", "RECEIVED", "2026-12-11T18:01:00.000Z"),
    order("d2", "delivery", "PREPARING", "2026-12-11T18:02:00.000Z"),
    order("p2", "pickup", "BAKING", "2026-12-11T18:03:00.000Z"),
    order("d3", "delivery", "BAKING", "2026-12-11T18:04:00.000Z"),
  ];
  const groups = groupByStatus(orders);
  assert.deepEqual(groups.RECEIVED.map((o) => o.id), ["d1", "p1"]);
  assert.deepEqual(groups.PREPARING.map((o) => o.id), ["d2"]);
  assert.deepEqual(groups.BAKING.map((o) => o.id), ["p2", "d3"]);
});

test("groupByStatus separates delivery-only and pickup-only tail statuses", () => {
  const orders = [
    order("d-out", "delivery", "OUT_FOR_DELIVERY", "2026-12-11T18:00:00.000Z"),
    order("p-ready", "pickup", "READY_FOR_PICKUP", "2026-12-11T18:01:00.000Z"),
    order("d-bake", "delivery", "BAKING", "2026-12-11T18:02:00.000Z"),
    order("p-bake", "pickup", "BAKING", "2026-12-11T18:03:00.000Z"),
  ];
  const groups = groupByStatus(orders);
  assert.deepEqual(groups.OUT_FOR_DELIVERY.map((o) => o.id), ["d-out"]);
  assert.deepEqual(groups.READY_FOR_PICKUP.map((o) => o.id), ["p-ready"]);
  assert.equal(groups.OUT_FOR_DELIVERY.some((o) => o.mode === "pickup"), false);
  assert.equal(groups.READY_FOR_PICKUP.some((o) => o.mode === "delivery"), false);
});

test("groupByStatus keeps oldest first inside each group", () => {
  const orders = [
    order("r-late", "delivery", "RECEIVED", "2026-12-11T18:30:00.000Z"),
    order("r-early", "pickup", "RECEIVED", "2026-12-11T18:00:00.000Z"),
    order("r-mid", "delivery", "RECEIVED", "2026-12-11T18:15:00.000Z"),
    order("b-late", "pickup", "BAKING", "2026-12-11T18:20:00.000Z"),
    order("b-early", "delivery", "BAKING", "2026-12-11T18:05:00.000Z"),
  ];
  const groups = groupByStatus(orders);
  assert.deepEqual(groups.RECEIVED.map((o) => o.id), ["r-early", "r-mid", "r-late"]);
  assert.deepEqual(groups.BAKING.map((o) => o.id), ["b-early", "b-late"]);
});

test("groupByStatus excludes final statuses", () => {
  const orders = [
    order("done-d", "delivery", "DELIVERED", "2026-12-11T18:00:00.000Z"),
    order("done-p", "pickup", "PICKED_UP", "2026-12-11T18:01:00.000Z"),
    order("gone", "delivery", "CANCELLED", "2026-12-11T18:02:00.000Z"),
    order("open", "delivery", "RECEIVED", "2026-12-11T18:03:00.000Z"),
  ];
  const groups = groupByStatus(orders);
  assert.deepEqual(Object.keys(groups), ["RECEIVED"]);
  assert.deepEqual(groups.RECEIVED.map((o) => o.id), ["open"]);
});

test("groupByStatus returns {} for empty or no-open input", () => {
  assert.deepEqual(groupByStatus([]), {});
  assert.deepEqual(groupByStatus(null), {});
  assert.deepEqual(groupByStatus(undefined), {});
  assert.deepEqual(
    groupByStatus([order("x", "delivery", "DELIVERED", "2026-12-11T18:00:00.000Z")]),
    {},
  );
});

test("groupByStatus drops null, non-object and status-less entries", () => {
  const orders = [
    null,
    42,
    { id: "no-status", mode: "delivery" },
    { id: "bad-status", mode: "pickup", status: {} },
    order("keep", "delivery", "RECEIVED", "2026-12-11T18:00:00.000Z"),
  ];
  const groups = groupByStatus(orders);
  assert.deepEqual(Object.keys(groups), ["RECEIVED"]);
  assert.deepEqual(groups.RECEIVED.map((o) => o.id), ["keep"]);
});

test("groupByStatus inserts keys in canonical order regardless of input order", () => {
  const orders = [
    order("p-ready", "pickup", "READY_FOR_PICKUP", "2026-12-11T18:00:00.000Z"),
    order("d-out", "delivery", "OUT_FOR_DELIVERY", "2026-12-11T18:01:00.000Z"),
    order("baking", "delivery", "BAKING", "2026-12-11T18:02:00.000Z"),
    order("prep", "pickup", "PREPARING", "2026-12-11T18:03:00.000Z"),
    order("received", "delivery", "RECEIVED", "2026-12-11T18:04:00.000Z"),
  ];
  assert.deepEqual(Object.keys(groupByStatus(orders)), [
    "RECEIVED",
    "PREPARING",
    "BAKING",
    "OUT_FOR_DELIVERY",
    "READY_FOR_PICKUP",
  ]);
});

test("groupByStatus puts unknown statuses after canonical ones in first-appearance order", () => {
  const orders = [
    order("u2", "delivery", "WEIRD_TWO", "2026-12-11T18:10:00.000Z"),
    order("known", "delivery", "RECEIVED", "2026-12-11T18:05:00.000Z"),
    order("u1", "pickup", "WEIRD_ONE", "2026-12-11T18:00:00.000Z"),
    order("u2b", "delivery", "WEIRD_TWO", "2026-12-11T18:20:00.000Z"),
  ];
  const groups = groupByStatus(orders);
  // Sorted oldest-first: u1 (18:00), known (18:05), u2 (18:10), u2b (18:20).
  assert.deepEqual(Object.keys(groups), ["RECEIVED", "WEIRD_ONE", "WEIRD_TWO"]);
  assert.deepEqual(groups.WEIRD_TWO.map((o) => o.id), ["u2", "u2b"]);
});

// ---------------------------------------------------------------- nextStatus

test("nextStatus follows every delivery transition", () => {
  assert.equal(nextStatus(order("1", "delivery", "RECEIVED")), "PREPARING");
  assert.equal(nextStatus(order("1", "delivery", "PREPARING")), "BAKING");
  assert.equal(nextStatus(order("1", "delivery", "BAKING")), "OUT_FOR_DELIVERY");
  assert.equal(nextStatus(order("1", "delivery", "OUT_FOR_DELIVERY")), "DELIVERED");
  assert.equal(nextStatus(order("1", "delivery", "DELIVERED")), null);
});

test("nextStatus follows every pickup transition", () => {
  assert.equal(nextStatus(order("1", "pickup", "RECEIVED")), "PREPARING");
  assert.equal(nextStatus(order("1", "pickup", "PREPARING")), "BAKING");
  assert.equal(nextStatus(order("1", "pickup", "BAKING")), "READY_FOR_PICKUP");
  assert.equal(nextStatus(order("1", "pickup", "READY_FOR_PICKUP")), "PICKED_UP");
  assert.equal(nextStatus(order("1", "pickup", "PICKED_UP")), null);
});

test("nextStatus returns null for final and cancelled statuses in both modes", () => {
  assert.equal(nextStatus(order("1", "delivery", "DELIVERED")), null);
  assert.equal(nextStatus(order("1", "delivery", "CANCELLED")), null);
  assert.equal(nextStatus(order("1", "pickup", "PICKED_UP")), null);
  assert.equal(nextStatus(order("1", "pickup", "CANCELLED")), null);
});

test("nextStatus returns null for unknown or cross-mode statuses", () => {
  assert.equal(nextStatus(order("1", "delivery", "NOPE")), null);
  assert.equal(nextStatus(order("1", "pickup", "NOPE")), null);
  assert.equal(nextStatus(order("1", "delivery", "READY_FOR_PICKUP")), null);
  assert.equal(nextStatus(order("1", "pickup", "OUT_FOR_DELIVERY")), null);
  assert.equal(nextStatus(order("1", "delivery", "PICKED_UP")), null);
  assert.equal(nextStatus(order("1", "pickup", "DELIVERED")), null);
});

test("nextStatus returns null for any mode other than exactly delivery or pickup", () => {
  assert.equal(nextStatus(order("1", "dine-in", "RECEIVED")), null);
  assert.equal(nextStatus(order("1", "dine-in", "BAKING")), null);
  assert.equal(nextStatus(order("1", undefined, "BAKING")), null);
  assert.equal(nextStatus(order("1", "", "RECEIVED")), null);
  assert.equal(nextStatus({ id: "1", status: "BAKING" }), null);
  assert.equal(nextStatus(order("1", "Delivery", "BAKING")), null);
  assert.equal(nextStatus(order("1", "PICKUP", "RECEIVED")), null);
  assert.equal(nextStatus(order("1", "__proto__", "RECEIVED")), null);
  assert.equal(nextStatus(order("1", "constructor", "RECEIVED")), null);
});

test("nextStatus returns null for invalid orders", () => {
  assert.equal(nextStatus(null), null);
  assert.equal(nextStatus(undefined), null);
  assert.equal(nextStatus({}), null);
  assert.equal(nextStatus({ mode: "pickup" }), null);
  assert.equal(nextStatus({ mode: "delivery", status: 5 }), null);
  assert.equal(nextStatus("RECEIVED"), null);
  assert.equal(nextStatus(42), null);
  assert.equal(nextStatus([]), null);
});

// ----------------------------------------------------------------- canCancel

test("canCancel is true only for RECEIVED and PREPARING in both modes", () => {
  for (const mode of ["delivery", "pickup"]) {
    assert.equal(canCancel(order("1", mode, "RECEIVED")), true);
    assert.equal(canCancel(order("1", mode, "PREPARING")), true);
  }
});

test("canCancel is false for later and final statuses", () => {
  for (const status of [
    "BAKING",
    "OUT_FOR_DELIVERY",
    "READY_FOR_PICKUP",
    "DELIVERED",
    "PICKED_UP",
    "CANCELLED",
    "UNKNOWN",
  ]) {
    assert.equal(canCancel(order("1", "delivery", status)), false, status);
    assert.equal(canCancel(order("1", "pickup", status)), false, status);
  }
});

test("canCancel is false for invalid orders", () => {
  assert.equal(canCancel(null), false);
  assert.equal(canCancel(undefined), false);
  assert.equal(canCancel({}), false);
  assert.equal(canCancel({ id: "1" }), false);
  assert.equal(canCancel("RECEIVED"), false);
  assert.equal(canCancel(42), false);
});

// --------------------------------------------------------------- actionLabel

test("actionLabel maps every next status to its label", () => {
  assert.equal(actionLabel(order("1", "delivery", "RECEIVED")), "Start preparing");
  assert.equal(actionLabel(order("1", "pickup", "RECEIVED")), "Start preparing");
  assert.equal(actionLabel(order("1", "delivery", "PREPARING")), "Start baking");
  assert.equal(actionLabel(order("1", "pickup", "PREPARING")), "Start baking");
  assert.equal(actionLabel(order("1", "delivery", "BAKING")), "Send out for delivery");
  assert.equal(actionLabel(order("1", "pickup", "BAKING")), "Mark ready for pickup");
  assert.equal(actionLabel(order("1", "delivery", "OUT_FOR_DELIVERY")), "Mark delivered");
  assert.equal(actionLabel(order("1", "pickup", "READY_FOR_PICKUP")), "Mark picked up");
});

test("actionLabel returns null for final, cancelled, unknown and invalid orders", () => {
  assert.equal(actionLabel(order("1", "delivery", "DELIVERED")), null);
  assert.equal(actionLabel(order("1", "pickup", "PICKED_UP")), null);
  assert.equal(actionLabel(order("1", "delivery", "CANCELLED")), null);
  assert.equal(actionLabel(order("1", "pickup", "CANCELLED")), null);
  assert.equal(actionLabel(order("1", "delivery", "UNKNOWN")), null);
  assert.equal(actionLabel(null), null);
  assert.equal(actionLabel(undefined), null);
  assert.equal(actionLabel({}), null);
});
