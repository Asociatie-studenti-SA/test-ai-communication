import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const DELIVERY_FEE_CENTS = 250;
export const FREE_DELIVERY_FROM_CENTS = 2500;

export class PricingError extends Error {
  constructor(code, message = code) {
    super(message);
    this.name = 'PricingError';
    this.code = code;
  }
}

const DEFAULT_MENU_FILE = fileURLToPath(new URL('./menu.json', import.meta.url));

export function loadMenu(file) {
  const path = file === undefined ? DEFAULT_MENU_FILE : file;
  return JSON.parse(readFileSync(path, 'utf8'));
}

function findPizza(menu, pizzaId) {
  const pizzas = Array.isArray(menu?.pizzas) ? menu.pizzas : [];
  const pizza = pizzas.find((p) => p && p.id === pizzaId);
  if (!pizza) {
    throw new PricingError('UNKNOWN_PIZZA', `Unknown pizza: ${String(pizzaId)}`);
  }
  return pizza;
}

function findSize(menu, sizeId) {
  const sizes = Array.isArray(menu?.sizes) ? menu.sizes : [];
  const size = sizes.find((s) => s && s.id === sizeId);
  if (!size) {
    throw new PricingError('BAD_SIZE', `Unknown size: ${String(sizeId)}`);
  }
  return size;
}

// Validates extras and returns the matching menu extra objects.
// Order within extras: TOO_MANY_EXTRAS, then DUPLICATE_EXTRA, then UNKNOWN_EXTRA.
function resolveExtras(menu, extras) {
  if (extras === undefined) return [];
  if (!Array.isArray(extras)) {
    throw new PricingError('UNKNOWN_EXTRA', 'extras must be an array of extra ids');
  }
  if (extras.length > 6) {
    throw new PricingError('TOO_MANY_EXTRAS', 'At most 6 extras per line');
  }
  if (new Set(extras).size !== extras.length) {
    throw new PricingError('DUPLICATE_EXTRA', 'Extras must be unique');
  }
  const available = Array.isArray(menu?.extras) ? menu.extras : [];
  return extras.map((id) => {
    const extra = available.find((e) => e && e.id === id);
    if (!extra) {
      throw new PricingError('UNKNOWN_EXTRA', `Unknown extra: ${String(id)}`);
    }
    return extra;
  });
}

function computeUnitCents(pizza, size, extraObjects) {
  const extrasTotal = extraObjects.reduce((sum, e) => sum + e.priceCents, 0);
  return Math.round(pizza.basePriceCents * size.multiplier) + extrasTotal;
}

export function unitPriceCents(menu, item) {
  const { pizzaId, size, extras } = item ?? {};
  const pizza = findPizza(menu, pizzaId);
  const sizeObject = findSize(menu, size);
  const extraObjects = resolveExtras(menu, extras);
  return computeUnitCents(pizza, sizeObject, extraObjects);
}

// Error precedence (order-level first, then per line):
// BAD_MODE, EMPTY_ORDER, TOO_MANY_LINES, then per line in order:
// UNKNOWN_PIZZA, BAD_SIZE, BAD_QTY, TOO_MANY_EXTRAS, DUPLICATE_EXTRA, UNKNOWN_EXTRA.
export function priceOrder(menu, items, mode) {
  if (mode !== 'delivery' && mode !== 'pickup') {
    throw new PricingError('BAD_MODE', `Mode must be "delivery" or "pickup": ${String(mode)}`);
  }
  if (!Array.isArray(items) || items.length === 0) {
    throw new PricingError('EMPTY_ORDER', 'Order must contain at least one item');
  }
  if (items.length > 20) {
    throw new PricingError('TOO_MANY_LINES', 'At most 20 lines per order');
  }

  const lines = items.map((item) => {
    const { pizzaId, size, extras, qty } = item ?? {};
    const pizza = findPizza(menu, pizzaId);
    const sizeObject = findSize(menu, size);
    if (!Number.isInteger(qty) || qty < 1 || qty > 20) {
      throw new PricingError('BAD_QTY', `qty must be an integer 1..20: ${String(qty)}`);
    }
    const extraObjects = resolveExtras(menu, extras);
    const extrasCopy = extras === undefined ? [] : [...extras];
    const unitCents = computeUnitCents(pizza, sizeObject, extraObjects);
    return {
      pizzaId: pizza.id,
      name: pizza.name,
      size: sizeObject.id,
      extras: extrasCopy,
      qty,
      unitCents,
      lineCents: unitCents * qty,
    };
  });

  const subtotalCents = lines.reduce((sum, line) => sum + line.lineCents, 0);
  const deliveryFeeCents =
    mode === 'delivery' && subtotalCents < FREE_DELIVERY_FROM_CENTS ? DELIVERY_FEE_CENTS : 0;

  return {
    lines,
    subtotalCents,
    deliveryFeeCents,
    totalCents: subtotalCents + deliveryFeeCents,
  };
}
