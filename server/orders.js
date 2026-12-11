// PizzaSwarm orders store (SPEC section 5).
// Persists as a JSON array of orders; writes are serialized through a
// single promise queue and written atomically via `${file}.tmp` + rename.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const STATUSES = {
  delivery: ["RECEIVED", "PREPARING", "BAKING", "OUT_FOR_DELIVERY", "DELIVERED"],
  pickup: ["RECEIVED", "PREPARING", "BAKING", "READY_FOR_PICKUP", "PICKED_UP"],
};

export const FINAL = ["DELIVERED", "PICKED_UP", "CANCELLED"];

const CANCELLABLE = ["RECEIVED", "PREPARING"];
const ID_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export class OrderError extends Error {
  constructor(code, message) {
    super(message ?? code);
    this.name = "OrderError";
    this.code = code;
  }
}

function clone(value) {
  return value === undefined ? value : structuredClone(value);
}

function normalizeNow(now) {
  // now() may return a Date, an ISO string, or epoch milliseconds.
  return new Date(now()).toISOString();
}

export function createOrderStore({ file = null, now = () => new Date() } = {}) {
  let orders = [];
  const seqById = new Map();
  let nextSeq = 0;

  // Load synchronously at construction: missing file = empty store.
  if (file !== null && file !== undefined) {
    let raw = null;
    try {
      raw = fs.readFileSync(file, "utf8");
    } catch (err) {
      if (err.code !== "ENOENT") throw err;
      raw = null;
    }
    if (raw !== null && raw.trim() !== "") {
      const parsed = JSON.parse(raw);
      const arr = Array.isArray(parsed)
        ? parsed
        : parsed && Array.isArray(parsed.orders)
          ? parsed.orders
          : null;
      if (!arr) {
        throw new Error(`Invalid orders file: ${file}`);
      }
      orders = arr;
    }
  }
  for (const order of orders) {
    seqById.set(order.id, nextSeq++);
  }

  // Single promise queue serializing every mutation (and thus every write).
  let queue = Promise.resolve();
  function enqueue(fn) {
    const run = queue.then(() => fn());
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async function persist() {
    if (file === null || file === undefined) return;
    const dir = path.dirname(file);
    await fs.promises.mkdir(dir, { recursive: true });
    const tmp = `${file}.tmp`;
    await fs.promises.writeFile(tmp, `${JSON.stringify(orders, null, 2)}\n`, "utf8");
    await fs.promises.rename(tmp, file);
  }

  function generateId() {
    for (;;) {
      let suffix = "";
      for (let i = 0; i < 6; i += 1) {
        suffix += ID_ALPHABET[crypto.randomInt(ID_ALPHABET.length)];
      }
      const id = `PZ-${suffix}`;
      if (!orders.some((o) => o.id === id)) return id;
    }
  }

  async function transition(order, nextStatus) {
    const prevStatus = order.status;
    const prevUpdatedAt = order.updatedAt;
    const prevHistoryLength = order.history.length;
    const at = normalizeNow(now);
    order.status = nextStatus;
    order.updatedAt = at;
    order.history.push({ status: nextStatus, at });
    try {
      await persist();
    } catch (err) {
      order.status = prevStatus;
      order.updatedAt = prevUpdatedAt;
      order.history.length = prevHistoryLength;
      throw err;
    }
    return clone(order);
  }

  function findOrThrow(id) {
    const order = orders.find((o) => o.id === id);
    if (!order) {
      throw new OrderError("NOT_FOUND", `Order not found: ${id}`);
    }
    return order;
  }

  return {
    create(input = {}) {
      return enqueue(async () => {
        const { customer, mode, payment, priced } = input ?? {};
        const at = normalizeNow(now);
        const order = {
          id: generateId(),
          createdAt: at,
          updatedAt: at,
          status: "RECEIVED",
          history: [{ status: "RECEIVED", at }],
          customer: {
            name: customer?.name,
            phone: customer?.phone,
            address: mode === "pickup" ? null : (customer?.address ?? null),
          },
          mode,
          payment,
          lines: priced?.lines ? clone(priced.lines) : [],
          subtotalCents: priced?.subtotalCents,
          deliveryFeeCents: priced?.deliveryFeeCents,
          totalCents: priced?.totalCents,
          etaMinutes: mode === "pickup" ? 20 : 40,
        };
        orders.push(order);
        seqById.set(order.id, nextSeq++);
        try {
          await persist();
        } catch (err) {
          orders = orders.filter((o) => o !== order);
          seqById.delete(order.id);
          throw err;
        }
        return clone(order);
      });
    },

    get(id) {
      const order = orders.find((o) => o.id === id);
      return order ? clone(order) : null;
    },

    list({ status } = {}) {
      const selected =
        status === undefined ? [...orders] : orders.filter((o) => o.status === status);
      selected.sort((a, b) => {
        const ta = Date.parse(a.createdAt);
        const tb = Date.parse(b.createdAt);
        if (!Number.isNaN(ta) && !Number.isNaN(tb) && ta !== tb) return tb - ta;
        if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
        // Ties: later insertion first.
        return (seqById.get(b.id) ?? 0) - (seqById.get(a.id) ?? 0);
      });
      return selected.map((o) => clone(o));
    },

    advance(id) {
      return enqueue(async () => {
        const order = findOrThrow(id);
        if (FINAL.includes(order.status)) {
          throw new OrderError(
            "FINAL_STATUS",
            `Order ${order.id} is in final status ${order.status}`,
          );
        }
        const flow = STATUSES[order.mode] ?? STATUSES.delivery;
        const idx = flow.indexOf(order.status);
        if (idx === -1 || idx === flow.length - 1) {
          throw new OrderError(
            "FINAL_STATUS",
            `Order ${order.id} cannot advance from ${order.status}`,
          );
        }
        return transition(order, flow[idx + 1]);
      });
    },

    cancel(id) {
      return enqueue(async () => {
        const order = findOrThrow(id);
        // Decision: CANNOT_CANCEL for any non-cancellable status, including
        // final statuses. FINAL_STATUS is reserved for advance-on-final.
        if (!CANCELLABLE.includes(order.status)) {
          throw new OrderError(
            "CANNOT_CANCEL",
            `Order ${order.id} cannot be cancelled from ${order.status}`,
          );
        }
        return transition(order, "CANCELLED");
      });
    },
  };
}
