// PizzaSwarm orders store (SPEC section 5).
// Persists as a JSON array of orders; writes are serialized through a
// single promise queue and written atomically via `${file}.tmp` + rename.
// Hardening (S2b): in-memory state is committed only after the write to
// disk succeeds, so reads never observe an order/status that is not yet
// persisted; the mode is validated with Object.hasOwn; the loaded file is
// validated strictly; files are written with mode 0o600 and fsynced.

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
const KNOWN_STATUSES = new Set([...STATUSES.delivery, ...STATUSES.pickup, "CANCELLED"]);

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

function isPlainRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateLoadedOrders(parsed, file) {
  const invalid = () => new Error(`Invalid orders file: ${file}`);
  if (!Array.isArray(parsed)) throw invalid();
  const seenIds = new Set();
  for (const order of parsed) {
    if (!isPlainRecord(order)) throw invalid();
    if (typeof order.id !== "string" || order.id.length === 0) throw invalid();
    if (seenIds.has(order.id)) throw invalid();
    seenIds.add(order.id);
    if (typeof order.mode !== "string" || !Object.hasOwn(STATUSES, order.mode)) throw invalid();
    if (
      typeof order.status !== "string" ||
      (order.status !== "CANCELLED" && !STATUSES[order.mode].includes(order.status))
    ) {
      throw invalid();
    }
    if (typeof order.createdAt !== "string" || order.createdAt.length === 0) throw invalid();
    if (!Array.isArray(order.history)) throw invalid();
    for (const entry of order.history) {
      if (
        !isPlainRecord(entry) ||
        typeof entry.status !== "string" ||
        !KNOWN_STATUSES.has(entry.status) ||
        typeof entry.at !== "string"
      ) {
        throw invalid();
      }
    }
  }
  return parsed;
}

export function createOrderStore({ file = null, now = () => new Date() } = {}) {
  const byId = new Map();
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
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw new Error(`Invalid orders file: ${file}`);
      }
      for (const order of validateLoadedOrders(parsed, file)) {
        byId.set(order.id, order);
        seqById.set(order.id, nextSeq++);
      }
    }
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

  // Persist a candidate snapshot. Callers commit it to `byId` only after
  // this resolves, so a failed write leaves in-memory state unchanged.
  async function persist(candidate) {
    if (file === null || file === undefined) return;
    const dir = path.dirname(file);
    await fs.promises.mkdir(dir, { recursive: true });
    const tmp = `${file}.tmp`;
    try {
      const handle = await fs.promises.open(tmp, "w", 0o600);
      try {
        // Ensure a pre-existing stale .tmp with looser permissions gets 0o600 on POSIX.
        await handle.chmod(0o600).catch(() => {});
        await handle.writeFile(`${JSON.stringify(candidate, null, 2)}\n`, "utf8");
        await handle.sync();
      } finally {
        await handle.close();
      }
      await fs.promises.rename(tmp, file);
    } catch (err) {
      await fs.promises.rm(tmp, { force: true }).catch(() => {});
      throw err;
    }
  }

  function generateId() {
    for (;;) {
      let suffix = "";
      for (let i = 0; i < 6; i += 1) {
        suffix += ID_ALPHABET[crypto.randomInt(ID_ALPHABET.length)];
      }
      const id = `PZ-${suffix}`;
      if (!byId.has(id)) return id;
    }
  }

  function findOrThrow(id) {
    const order = byId.get(id);
    if (!order) {
      throw new OrderError("NOT_FOUND", `Order not found: ${id}`);
    }
    return order;
  }

  // Build the successor order without mutating the committed one, persist
  // the candidate state, and only then commit it.
  async function transition(id, nextStatus) {
    const current = byId.get(id);
    const at = normalizeNow(now);
    const next = clone(current);
    next.status = nextStatus;
    next.updatedAt = at;
    next.history.push({ status: nextStatus, at });
    const candidate = [...byId.values()].map((o) => (o.id === id ? next : o));
    await persist(candidate);
    byId.set(id, next);
    return clone(next);
  }

  return {
    create(input = {}) {
      return enqueue(async () => {
        const { customer, mode, payment, priced } = input ?? {};
        if (typeof mode !== "string" || !Object.hasOwn(STATUSES, mode)) {
          throw new OrderError("BAD_MODE", `Unknown mode: ${mode}`);
        }
        const at = normalizeNow(now);
        const order = clone({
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
          lines: priced?.lines ?? [],
          subtotalCents: priced?.subtotalCents,
          deliveryFeeCents: priced?.deliveryFeeCents,
          totalCents: priced?.totalCents,
          etaMinutes: mode === "pickup" ? 20 : 40,
        });
        await persist([...byId.values(), order]);
        byId.set(order.id, order);
        seqById.set(order.id, nextSeq++);
        return clone(order);
      });
    },

    get(id) {
      const order = byId.get(id);
      return order ? clone(order) : null;
    },

    list({ status } = {}) {
      const selected =
        status === undefined ? [...byId.values()] : [...byId.values()].filter((o) => o.status === status);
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
        const flow = Object.hasOwn(STATUSES, order.mode) ? STATUSES[order.mode] : null;
        if (!flow) {
          throw new OrderError(
            "FINAL_STATUS",
            `Order ${order.id} cannot advance: unknown mode ${order.mode}`,
          );
        }
        const idx = flow.indexOf(order.status);
        if (idx === -1 || idx === flow.length - 1) {
          throw new OrderError(
            "FINAL_STATUS",
            `Order ${order.id} cannot advance from ${order.status}`,
          );
        }
        return transition(id, flow[idx + 1]);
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
        return transition(id, "CANCELLED");
      });
    },
  };
}
