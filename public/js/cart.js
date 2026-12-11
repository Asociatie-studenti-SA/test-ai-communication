const CART_KEY = "pizzaswarm.cart.v1";
const MAX_QTY = 20;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function clampQty(rawQty, fallback) {
  if (typeof rawQty !== "number" || !Number.isFinite(rawQty)) {
    return fallback;
  }
  const qty = Math.trunc(rawQty);
  if (qty < 1) return 1;
  if (qty > MAX_QTY) return MAX_QTY;
  return qty;
}

function normalizeExtras(rawExtras) {
  if (!Array.isArray(rawExtras)) return [];
  const seen = new Set();
  const extras = [];
  for (const extra of rawExtras) {
    if (typeof extra !== "string" || extra.length === 0) continue;
    if (seen.has(extra)) continue;
    seen.add(extra);
    extras.push(extra);
  }
  extras.sort();
  return extras;
}

function normalizeItem(rawItem, { defaultQty = null } = {}) {
  if (!isPlainObject(rawItem)) return null;
  if (typeof rawItem.pizzaId !== "string" || rawItem.pizzaId.length === 0) return null;
  if (typeof rawItem.size !== "string" || rawItem.size.length === 0) return null;

  let qty;
  if (typeof rawItem.qty !== "number" || !Number.isFinite(rawItem.qty)) {
    if (defaultQty === null) return null;
    qty = defaultQty;
  } else {
    qty = clampQty(rawItem.qty, defaultQty === null ? null : defaultQty);
    if (qty === null) return null;
  }

  return {
    pizzaId: rawItem.pizzaId,
    size: rawItem.size,
    extras: normalizeExtras(rawItem.extras),
    qty,
  };
}

function cloneItem(item) {
  return {
    pizzaId: item.pizzaId,
    size: item.size,
    extras: [...item.extras],
    qty: item.qty,
  };
}

function normalizeCart(cart) {
  if (!isPlainObject(cart)) {
    return { mode: "delivery", items: [] };
  }
  const mode = cart.mode === "pickup" || cart.mode === "delivery" ? cart.mode : "delivery";
  const rawItems = Array.isArray(cart.items) ? cart.items : [];
  const items = [];
  for (const rawItem of rawItems) {
    const item = normalizeItem(rawItem);
    if (item) items.push(item);
  }
  return { mode, items };
}

function extrasEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function emptyCart() {
  return { mode: "delivery", items: [] };
}

export function loadCart(storage) {
  if (!storage || typeof storage.getItem !== "function") {
    return emptyCart();
  }
  let raw;
  try {
    raw = storage.getItem(CART_KEY);
  } catch {
    return emptyCart();
  }
  if (typeof raw !== "string" || raw.length === 0) {
    return emptyCart();
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return emptyCart();
  }
  if (!isPlainObject(parsed)) {
    return emptyCart();
  }
  return normalizeCart(parsed);
}

export function saveCart(cart, storage) {
  const normalized = normalizeCart(cart);
  if (storage && typeof storage.setItem === "function") {
    try {
      storage.setItem(CART_KEY, JSON.stringify(normalized));
    } catch {
      // Storage may be unavailable (e.g. private mode); still return the copy.
    }
  }
  return normalized;
}

export function addItem(cart, item) {
  const base = normalizeCart(cart);
  const normalizedItem = normalizeItem(item, { defaultQty: 1 });
  if (!normalizedItem) {
    return { mode: base.mode, items: base.items.map(cloneItem) };
  }

  const items = base.items.map(cloneItem);
  const existingIndex = items.findIndex(
    (line) =>
      line.pizzaId === normalizedItem.pizzaId &&
      line.size === normalizedItem.size &&
      extrasEqual(line.extras, normalizedItem.extras),
  );

  if (existingIndex >= 0) {
    const existing = items[existingIndex];
    items[existingIndex] = {
      ...existing,
      extras: [...existing.extras],
      qty: Math.min(MAX_QTY, existing.qty + normalizedItem.qty),
    };
  } else {
    items.push(cloneItem(normalizedItem));
  }

  return { mode: base.mode, items };
}

export function removeItem(cart, index) {
  const base = normalizeCart(cart);
  if (!Number.isInteger(index) || index < 0 || index >= base.items.length) {
    return { mode: base.mode, items: base.items.map(cloneItem) };
  }
  const items = base.items.map(cloneItem);
  items.splice(index, 1);
  return { mode: base.mode, items };
}

export function setQty(cart, index, qty) {
  const base = normalizeCart(cart);
  if (typeof qty !== "number" || !Number.isFinite(qty)) {
    return { mode: base.mode, items: base.items.map(cloneItem) };
  }
  if (!Number.isInteger(index) || index < 0 || index >= base.items.length) {
    return { mode: base.mode, items: base.items.map(cloneItem) };
  }

  const items = base.items.map(cloneItem);
  if (qty < 1) {
    items.splice(index, 1);
    return { mode: base.mode, items };
  }
  const nextQty = qty > MAX_QTY ? MAX_QTY : Math.trunc(qty);
  items[index] = { ...items[index], extras: [...items[index].extras], qty: nextQty };
  return { mode: base.mode, items };
}

export function setMode(cart, mode) {
  const base = normalizeCart(cart);
  if (mode !== "delivery" && mode !== "pickup") {
    return { mode: base.mode, items: base.items.map(cloneItem) };
  }
  return { mode, items: base.items.map(cloneItem) };
}

export function clearCart(storage) {
  if (!storage || typeof storage.removeItem !== "function") {
    return;
  }
  try {
    storage.removeItem(CART_KEY);
  } catch {
    // Ignore unavailable storage.
  }
}

export function itemCount(cart) {
  if (!isPlainObject(cart) || !Array.isArray(cart.items)) {
    return 0;
  }
  let total = 0;
  for (const item of cart.items) {
    if (!isPlainObject(item)) continue;
    if (typeof item.qty !== "number" || !Number.isFinite(item.qty)) continue;
    const qty = Math.trunc(item.qty);
    if (qty > 0) total += qty;
  }
  return total;
}
