// Pure kitchen order logic. No imports, no DOM, no fetch.

const DELIVERY_FLOW = [
  "RECEIVED",
  "PREPARING",
  "BAKING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

const PICKUP_FLOW = [
  "RECEIVED",
  "PREPARING",
  "BAKING",
  "READY_FOR_PICKUP",
  "PICKED_UP",
];

const FLOWS = {
  delivery: DELIVERY_FLOW,
  pickup: PICKUP_FLOW,
};

const FINAL_STATUSES = new Set(["DELIVERED", "PICKED_UP", "CANCELLED"]);

const CANONICAL_ORDER = [
  "RECEIVED",
  "PREPARING",
  "BAKING",
  "OUT_FOR_DELIVERY",
  "READY_FOR_PICKUP",
];

const ACTION_LABELS = {
  PREPARING: "Start preparing",
  BAKING: "Start baking",
  OUT_FOR_DELIVERY: "Send out for delivery",
  READY_FOR_PICKUP: "Mark ready for pickup",
  DELIVERED: "Mark delivered",
  PICKED_UP: "Mark picked up",
};

function isPlainOrder(order) {
  return order !== null && typeof order === "object" && !Array.isArray(order);
}

// An entry counts as an order only if it is a plain object with a string status.
function hasStatus(order) {
  return isPlainOrder(order) && typeof order.status === "string";
}

function createdTime(order) {
  const value = order.createdAt;
  if (typeof value !== "string" && typeof value !== "number" && !(value instanceof Date)) {
    return NaN;
  }
  return new Date(value).getTime();
}

export function openOrders(orders) {
  if (!Array.isArray(orders)) return [];

  const decorated = [];
  for (let index = 0; index < orders.length; index += 1) {
    const order = orders[index];
    // Drop null, non-object and status-less entries.
    if (!hasStatus(order)) continue;
    if (FINAL_STATUSES.has(order.status)) continue;
    decorated.push({ order, index, time: createdTime(order) });
  }

  decorated.sort((a, b) => {
    const aValid = !Number.isNaN(a.time);
    const bValid = !Number.isNaN(b.time);
    if (aValid && bValid) {
      if (a.time !== b.time) return a.time - b.time;
      return a.index - b.index;
    }
    if (aValid) return -1;
    if (bValid) return 1;
    return a.index - b.index;
  });

  return decorated.map((entry) => entry.order);
}

export function groupByStatus(orders) {
  const open = openOrders(orders);
  if (open.length === 0) return {};

  const groups = new Map();
  for (const order of open) {
    const key = order.status;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(order);
  }

  const result = {};
  for (const status of CANONICAL_ORDER) {
    if (groups.has(status)) {
      result[status] = groups.get(status);
      groups.delete(status);
    }
  }
  for (const [status, group] of groups) {
    result[status] = group;
  }
  return result;
}

export function nextStatus(order) {
  if (!hasStatus(order)) return null;
  // Only the two SPEC modes have a defined flow; anything else has no next step.
  // Object.hasOwn guards "__proto__"/"constructor" modes (plain lookup would
  // find Object.prototype instead of undefined).
  const flow = Object.hasOwn(FLOWS, order.mode) ? FLOWS[order.mode] : null;
  if (!flow) return null;
  const index = flow.indexOf(order.status);
  if (index === -1 || index >= flow.length - 1) return null;
  return flow[index + 1];
}

export function canCancel(order) {
  if (!hasStatus(order)) return false;
  return order.status === "RECEIVED" || order.status === "PREPARING";
}

export function actionLabel(order) {
  const next = nextStatus(order);
  if (next === null) return null;
  return ACTION_LABELS[next] ?? null;
}
