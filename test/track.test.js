import { test } from "node:test";
import assert from "node:assert/strict";
import {
  stepsFor,
  currentStepIndex,
  isFinal,
  etaText,
} from "../public/js/track-logic.js";

const DELIVERY = [
  "RECEIVED",
  "PREPARING",
  "BAKING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];
const PICKUP = [
  "RECEIVED",
  "PREPARING",
  "BAKING",
  "READY_FOR_PICKUP",
  "PICKED_UP",
];

const CREATED = "2026-12-11T18:00:00.000Z";

function order(overrides = {}) {
  return {
    id: "PZ-TEST01",
    createdAt: CREATED,
    updatedAt: CREATED,
    status: "RECEIVED",
    history: [{ status: "RECEIVED", at: CREATED }],
    customer: { name: "Ana Pop", phone: "+40 712 345 678", address: "Str. Lunga 5" },
    mode: "delivery",
    payment: "cash",
    lines: [],
    subtotalCents: 2900,
    deliveryFeeCents: 0,
    totalCents: 2900,
    etaMinutes: 40,
    ...overrides,
  };
}

// ---- stepsFor ----

test("stepsFor returns the exact delivery flow", () => {
  assert.deepEqual(stepsFor("delivery"), DELIVERY);
});

test("stepsFor returns the exact pickup flow", () => {
  assert.deepEqual(stepsFor("pickup"), PICKUP);
});

test("stepsFor returns a fresh copy each call", () => {
  const first = stepsFor("delivery");
  const second = stepsFor("delivery");
  assert.notEqual(first, second);

  first.push("HACKED");
  first[0] = "HACKED";
  assert.deepEqual(stepsFor("delivery"), DELIVERY);
  assert.deepEqual(second, DELIVERY);

  const pickup = stepsFor("pickup");
  pickup.length = 0;
  assert.deepEqual(stepsFor("pickup"), PICKUP);
});

test("stepsFor returns [] for unknown or missing modes", () => {
  for (const mode of [undefined, null, "", "DELIVERY", "dine-in", 0, 42, {}, []]) {
    assert.deepEqual(stepsFor(mode), [], `mode=${String(mode)}`);
  }
});

// ---- currentStepIndex ----

test("currentStepIndex for every delivery position", () => {
  DELIVERY.forEach((status, index) => {
    assert.equal(
      currentStepIndex(order({ mode: "delivery", status })),
      index,
      status,
    );
  });
});

test("currentStepIndex for every pickup position", () => {
  PICKUP.forEach((status, index) => {
    assert.equal(
      currentStepIndex(order({ mode: "pickup", status })),
      index,
      status,
    );
  });
  // READY_FOR_PICKUP is pickup index 3.
  assert.equal(
    currentStepIndex(order({ mode: "pickup", status: "READY_FOR_PICKUP" })),
    3,
  );
});

test("currentStepIndex returns -1 for CANCELLED in both modes", () => {
  assert.equal(currentStepIndex(order({ mode: "delivery", status: "CANCELLED" })), -1);
  assert.equal(currentStepIndex(order({ mode: "pickup", status: "CANCELLED" })), -1);
});

test("currentStepIndex returns -1 for a status outside the mode flow", () => {
  assert.equal(currentStepIndex(order({ mode: "delivery", status: "READY_FOR_PICKUP" })), -1);
  assert.equal(currentStepIndex(order({ mode: "pickup", status: "OUT_FOR_DELIVERY" })), -1);
  assert.equal(currentStepIndex(order({ mode: "delivery", status: "PICKED_UP" })), -1);
  assert.equal(currentStepIndex(order({ mode: "pickup", status: "DELIVERED" })), -1);
  assert.equal(currentStepIndex(order({ mode: "delivery", status: "BOGUS" })), -1);
  assert.equal(currentStepIndex(order({ mode: "unknown", status: "RECEIVED" })), -1);
  assert.equal(currentStepIndex(order({ status: "" })), -1);
});

test("currentStepIndex returns -1 for missing order or status", () => {
  assert.equal(currentStepIndex(null), -1);
  assert.equal(currentStepIndex(undefined), -1);
  assert.equal(currentStepIndex({}), -1);
  assert.equal(currentStepIndex({ mode: "delivery" }), -1);
  assert.equal(currentStepIndex({ mode: "delivery", status: null }), -1);
  assert.equal(currentStepIndex({ mode: "delivery", status: undefined }), -1);
});

// ---- isFinal ----

test("isFinal is true only for DELIVERED, PICKED_UP and CANCELLED", () => {
  for (const status of [...DELIVERY, ...PICKUP]) {
    const expected = ["DELIVERED", "PICKED_UP"].includes(status);
    assert.equal(isFinal(status), expected, status);
  }
  assert.equal(isFinal("CANCELLED"), true);

  for (const status of ["RECEIVED", "PREPARING", "BAKING", "OUT_FOR_DELIVERY", "READY_FOR_PICKUP"]) {
    assert.equal(isFinal(status), false, status);
  }
});

test("isFinal is false for bogus or missing statuses", () => {
  for (const status of [undefined, null, "", "BOGUS", "delivered", 0, 42, {}]) {
    assert.equal(isFinal(status), false, String(status));
  }
});

// ---- etaText ----

test("etaText mid-window: created 18:00, eta 40, now 18:10 -> 30 min left", () => {
  const o = order();
  assert.equal(etaText(o, new Date("2026-12-11T18:10:00.000Z")), "30 min left");
});

test("etaText rounds remaining minutes up (ceil)", () => {
  const o = order();
  // 18:10:30 -> 29.5 minutes remaining -> ceil 30.
  assert.equal(etaText(o, new Date("2026-12-11T18:10:30.000Z")), "30 min left");
  // 18:39:30 -> 0.5 minutes remaining -> ceil 1, always "min".
  assert.equal(etaText(o, new Date("2026-12-11T18:39:30.000Z")), "1 min left");
});

test("etaText at exactly the ETA instant is 'ETA reached'", () => {
  assert.equal(
    etaText(order(), new Date("2026-12-11T18:40:00.000Z")),
    "ETA reached",
  );
});

test("etaText past the ETA is 'ETA reached'", () => {
  assert.equal(
    etaText(order(), new Date("2026-12-11T18:41:00.000Z")),
    "ETA reached",
  );
  assert.equal(
    etaText(order({ status: "BAKING" }), new Date("2026-12-11T19:00:00.000Z")),
    "ETA reached",
  );
});

test("etaText for final statuses", () => {
  const now = new Date("2026-12-11T18:10:00.000Z");
  assert.equal(etaText(order({ status: "DELIVERED" }), now), "Delivered");
  assert.equal(
    etaText(order({ mode: "pickup", status: "PICKED_UP", etaMinutes: 20 }), now),
    "Picked up",
  );
  assert.equal(etaText(order({ status: "CANCELLED" }), now), "Cancelled");
  // Final status wins even past the ETA.
  const late = new Date("2026-12-11T19:00:00.000Z");
  assert.equal(etaText(order({ status: "DELIVERED" }), late), "Delivered");
  assert.equal(etaText(order({ status: "CANCELLED" }), late), "Cancelled");
});

test("etaText accepts now as a string and as an epoch number", () => {
  const o = order();
  const instant = new Date("2026-12-11T18:10:00.000Z");
  assert.equal(etaText(o, "2026-12-11T18:10:00.000Z"), "30 min left");
  assert.equal(etaText(o, instant.getTime()), "30 min left");
  assert.equal(etaText(o, instant), "30 min left");
});

test("etaText pickup case with etaMinutes 20", () => {
  const o = order({ mode: "pickup", status: "BAKING", etaMinutes: 20 });
  assert.equal(etaText(o, new Date("2026-12-11T18:05:00.000Z")), "15 min left");
  assert.equal(etaText(o, new Date("2026-12-11T18:20:00.000Z")), "ETA reached");
});

test("etaText returns 'ETA not available' for invalid inputs", () => {
  const now = new Date("2026-12-11T18:10:00.000Z");
  assert.equal(etaText(null, now), "ETA not available");
  assert.equal(etaText(undefined, now), "ETA not available");
  assert.equal(etaText({}, now), "ETA not available");
  assert.equal(etaText(order({ createdAt: "not-a-date" }), now), "ETA not available");
  assert.equal(etaText(order({ createdAt: undefined }), now), "ETA not available");
  assert.equal(etaText(order({ createdAt: null }), now), "ETA not available");
  assert.equal(etaText(order({ etaMinutes: undefined }), now), "ETA not available");
  assert.equal(etaText(order({ etaMinutes: NaN }), now), "ETA not available");
  assert.equal(etaText(order({ etaMinutes: Infinity }), now), "ETA not available");
  assert.equal(etaText(order({ etaMinutes: "40" }), now), "ETA not available");
  assert.equal(etaText(order(), "not-a-date"), "ETA not available");
  assert.equal(etaText(order(), new Date("invalid")), "ETA not available");
  assert.equal(etaText(order(), NaN), "ETA not available");
});

// ---- etaText: final statuses with null/missing createdAt/etaMinutes ----

test("etaText final statuses return label even with null createdAt", () => {
  const now = new Date("2026-12-11T18:10:00.000Z");
  assert.equal(etaText(order({ status: "DELIVERED", createdAt: null }), now), "Delivered");
  assert.equal(etaText(order({ status: "PICKED_UP", createdAt: null, mode: "pickup" }), now), "Picked up");
  assert.equal(etaText(order({ status: "CANCELLED", createdAt: null }), now), "Cancelled");
});

test("etaText final statuses return label even with null etaMinutes", () => {
  const now = new Date("2026-12-11T18:10:00.000Z");
  assert.equal(etaText(order({ status: "DELIVERED", etaMinutes: null }), now), "Delivered");
  assert.equal(etaText(order({ status: "PICKED_UP", etaMinutes: null, mode: "pickup" }), now), "Picked up");
  assert.equal(etaText(order({ status: "CANCELLED", etaMinutes: null }), now), "Cancelled");
});

test("etaText final statuses return label even with undefined createdAt and etaMinutes", () => {
  const now = new Date("2026-12-11T18:10:00.000Z");
  assert.equal(etaText(order({ status: "DELIVERED", createdAt: undefined, etaMinutes: undefined }), now), "Delivered");
  assert.equal(etaText(order({ status: "CANCELLED", createdAt: undefined, etaMinutes: undefined }), now), "Cancelled");
});

test("etaText final statuses return label even with invalid now", () => {
  assert.equal(etaText(order({ status: "DELIVERED" }), "not-a-date"), "Delivered");
  assert.equal(etaText(order({ status: "CANCELLED" }), NaN), "Cancelled");
  assert.equal(etaText(order({ status: "PICKED_UP", mode: "pickup" }), null), "Picked up");
});

// ---- etaText: clock skew (now before createdAt) ----

test("etaText clamps remaining to at most etaMinutes on clock skew", () => {
  // now is 5 minutes BEFORE createdAt — raw remaining would be 45 min,
  // but it must be clamped to etaMinutes (40).
  const o = order(); // etaMinutes = 40, createdAt = 18:00
  const beforeCreated = new Date("2026-12-11T17:55:00.000Z");
  assert.equal(etaText(o, beforeCreated), "40 min left");
});

test("etaText clamps correctly when now is far before createdAt", () => {
  const o = order({ etaMinutes: 20, mode: "pickup", status: "BAKING" });
  const farBefore = new Date("2026-12-11T17:00:00.000Z");
  assert.equal(etaText(o, farBefore), "20 min left");
});

// ---- etaText: ETA far in the past ----

test("etaText returns 'ETA reached' when ETA is far in the past", () => {
  const o = order(); // etaMinutes = 40, created 18:00
  // Now is 2 hours after creation — ETA was at 18:40
  assert.equal(etaText(o, new Date("2026-12-11T20:00:00.000Z")), "ETA reached");
});

test("etaText returns 'ETA reached' when now is days after creation", () => {
  const o = order({ status: "BAKING", etaMinutes: 40 });
  assert.equal(etaText(o, new Date("2026-12-15T12:00:00.000Z")), "ETA reached");
});

// ---- purity ----

test("logic functions never mutate their arguments", () => {
  const o = order({ status: "BAKING" });
  const before = JSON.parse(JSON.stringify(o));
  const now = new Date("2026-12-11T18:10:00.000Z");
  const nowMs = now.getTime();

  stepsFor(o.mode);
  currentStepIndex(o);
  isFinal(o.status);
  etaText(o, now);
  etaText(o, "2026-12-11T18:10:00.000Z");
  etaText(o, nowMs);

  assert.deepEqual(o, before);
  assert.equal(now.getTime(), nowMs);
});
