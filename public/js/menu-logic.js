// Pure decisions for the menu + cart page (no DOM, no fetch), tested in Node.
import { formatCents } from "./format.js";

export const MAX_LINE_QTY = 20;

export const MENU_ERROR_TEXT = "The menu is unavailable: the server could not be reached. Check your connection, then press Retry.";
export const QTY_HINT_TEXT = `Enter a whole number from 1 to ${MAX_LINE_QTY}.`;
export const UPDATING_TOTALS_TEXT = "Updating totals…";
const NETWORK_ERROR_TEXT = "Cannot reach the server. Totals are unavailable, please try again.";

function byId(list) {
  const map = new Map();
  for (const entry of Array.isArray(list) ? list : []) {
    if (entry && typeof entry.id === "string") map.set(entry.id, entry);
  }
  return map;
}

// Lookup maps for one GET /api/menu response.
export function indexMenu(menu) {
  const source = menu && typeof menu === "object" ? menu : {};
  return {
    pizzas: byId(source.pizzas),
    sizes: byId(source.sizes),
    extras: byId(source.extras),
  };
}

export function emptyMenuIndex() {
  return indexMenu(null);
}

export function isValidMenu(menu) {
  return Boolean(menu) && Array.isArray(menu.pizzas) && Array.isArray(menu.sizes);
}

// Local estimate shown before the server quote arrives; null when unknown.
export function unitPriceCents(menuIndex, { pizzaId, size, extras }) {
  const pizza = menuIndex.pizzas.get(pizzaId);
  const sizeEntry = menuIndex.sizes.get(size);
  if (!pizza || typeof pizza.basePriceCents !== "number") return null;
  if (!sizeEntry || typeof sizeEntry.multiplier !== "number") return null;
  let extrasCents = 0;
  for (const extraId of extras) {
    const extra = menuIndex.extras.get(extraId);
    if (!extra || typeof extra.priceCents !== "number") return null;
    extrasCents += extra.priceCents;
  }
  return Math.round(pizza.basePriceCents * sizeEntry.multiplier) + extrasCents;
}

// The single description of a cart line, e.g. "Pepperoni, Large 35 cm, Extra cheese".
// It is the visible line title and the base of every accessible name for the line.
export function describeLine(menuIndex, item) {
  const pizza = menuIndex.pizzas.get(item.pizzaId);
  const size = menuIndex.sizes.get(item.size);
  const parts = [pizza && pizza.name ? pizza.name : item.pizzaId, size && size.label ? size.label : item.size];
  for (const extraId of item.extras) {
    const extra = menuIndex.extras.get(extraId);
    parts.push(extra && extra.name ? extra.name : extraId);
  }
  return parts.join(", ");
}

// Accessible names start with the visible text ("Qty", "Remove").
export function lineLabels(description) {
  return {
    qty: `Qty, ${description}`,
    remove: `Remove ${description}`,
    removed: `Removed ${description}`,
    capped: `Maximum ${MAX_LINE_QTY} per line: ${description} set to ${MAX_LINE_QTY}.`,
  };
}

export function linePriceText(unitCents, qty, lineCents = unitCents * qty) {
  return `${formatCents(unitCents)} × ${qty} = ${formatCents(lineCents)}`;
}

// Line price text: the server quote's prices when known, else a local estimate.
export function linePriceFor(menuIndex, item, quotedLine) {
  if (quotedLine && Number.isInteger(quotedLine.unitCents)) {
    const lineCents = Number.isInteger(quotedLine.lineCents) ? quotedLine.lineCents : quotedLine.unitCents * item.qty;
    return linePriceText(quotedLine.unitCents, item.qty, lineCents);
  }
  const unit = unitPriceCents(menuIndex, item);
  return unit === null ? "" : linePriceText(unit, item.qty);
}

// Quote lines for `cart` from the last successful quote ({ key, quote }), or []
// when that quote was computed for a different cart.
export function quotedLines(lastQuote, cart) {
  if (!lastQuote || lastQuote.key !== cartKey(cart)) return [];
  return Array.isArray(lastQuote.quote.lines) ? lastQuote.quote.lines : [];
}

// Parses a qty field value. Returns a positive integer, or null when the value
// is not a whole number of at least 1. Values above 20 are kept so the caller
// can tell the user about the cap.
export function parseQty(value) {
  const text = String(value).trim();
  if (!/^\d+$/.test(text)) return null;
  const qty = Number(text);
  return qty >= 1 ? qty : null;
}

// Feedback after "Add to cart". `added` is the line qty after addItem minus the
// line qty before it, so the 20-per-line cap is detected from cart.js itself.
export function addFeedbackText({ description, requested, added, cartCount }) {
  const items = `${cartCount} ${cartCount === 1 ? "item" : "items"}`;
  if (added <= 0) {
    return `${description} is already at the maximum of ${MAX_LINE_QTY} per line. Cart: ${items}.`;
  }
  if (added < requested) {
    return `Added ${added} x ${description}. Maximum ${MAX_LINE_QTY} per line. Cart: ${items}.`;
  }
  return `Added ${added} x ${description}. Cart: ${items}.`;
}

// Text for a failed POST /api/quote. `status` is null when the request never
// reached the server; `body` is the parsed error body when there is one.
// A 2xx status means the server answered with a body that is not a quote.
export function quoteErrorText(status, body) {
  if (status === null) return NETWORK_ERROR_TEXT;
  if (status >= 200 && status < 300) return "Totals unavailable: unexpected server response. Please try again.";
  const message = body && body.error && typeof body.error.message === "string" ? body.error.message.trim() : "";
  if (message) return `Totals unavailable: ${message}`;
  return `Totals unavailable (server error ${status}). Please try again.`;
}

export function isValidQuote(data) {
  return (
    Boolean(data) &&
    Number.isInteger(data.subtotalCents) &&
    Number.isInteger(data.deliveryFeeCents) &&
    Number.isInteger(data.totalCents)
  );
}

export function totalsNoteText(mode, quote) {
  return mode === "delivery" && quote.deliveryFeeCents === 0 ? "Free delivery applied." : "";
}

// Request sequence: only the most recently started request may render.
export function createRequestSequence() {
  let latest = 0;
  return {
    next() {
      latest += 1;
      return latest;
    },
    isCurrent(id) {
      return id === latest;
    },
  };
}

export function cartKey(cart) {
  return JSON.stringify({ mode: cart.mode, items: cart.items });
}
