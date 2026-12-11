// Pure order-tracking logic (no DOM, no fetch, no imports; never mutates arguments).
// Flows: delivery = RECEIVED, PREPARING, BAKING, OUT_FOR_DELIVERY, DELIVERED;
//        pickup   = RECEIVED, PREPARING, BAKING, READY_FOR_PICKUP, PICKED_UP.
// stepsFor(mode) returns a fresh copy, or [] for any other mode.
// isFinal(status) is true only for DELIVERED, PICKED_UP, CANCELLED.
// currentStepIndex(order) is -1 for missing order/status, CANCELLED, or a
// status outside the order mode's flow.
// etaText(order, now): `now` is required (epoch ms, Date, or ISO string).
//   Returns "ETA not available" for invalid now or invalid order fields,
//   but final-status labels take priority over all validation.

export const STATUSES = Object.freeze({
  delivery: Object.freeze([
    "RECEIVED",
    "PREPARING",
    "BAKING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
  ]),
  pickup: Object.freeze([
    "RECEIVED",
    "PREPARING",
    "BAKING",
    "READY_FOR_PICKUP",
    "PICKED_UP",
  ]),
});

export const FINAL = Object.freeze(["DELIVERED", "PICKED_UP", "CANCELLED"]);

export function stepsFor(mode) {
  if (mode === "delivery") return [...STATUSES.delivery];
  if (mode === "pickup") return [...STATUSES.pickup];
  return [];
}

export function isFinal(status) {
  return FINAL.includes(status);
}

export function currentStepIndex(order) {
  if (!order || !order.status) return -1;
  if (order.status === "CANCELLED") return -1;
  return stepsFor(order.mode).indexOf(order.status);
}

function toMs(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  if (typeof value === "string") return Date.parse(value);
  return NaN;
}

export function etaText(order, now) {
  if (!order) return "ETA not available";

  // Final-status labels take priority over any missing/invalid fields.
  if (order.status === "CANCELLED") return "Cancelled";
  if (order.status === "DELIVERED") return "Delivered";
  if (order.status === "PICKED_UP") return "Picked up";

  const createdMs = Date.parse(order.createdAt);
  if (!Number.isFinite(createdMs)) return "ETA not available";

  if (typeof order.etaMinutes !== "number" || !Number.isFinite(order.etaMinutes)) {
    return "ETA not available";
  }

  const nowMs = toMs(now);
  if (!Number.isFinite(nowMs)) return "ETA not available";

  const etaAt = createdMs + order.etaMinutes * 60000;
  // Clamp remaining minutes to at most etaMinutes (handles clock skew where
  // the client clock is behind the server and "now" appears to be before createdAt).
  const rawRemaining = Math.ceil((etaAt - nowMs) / 60000);
  const remainingMinutes = Math.min(rawRemaining, order.etaMinutes);
  if (remainingMinutes > 0) return `${remainingMinutes} min left`;
  return "ETA reached";
}
