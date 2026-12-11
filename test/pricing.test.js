import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DELIVERY_FEE_CENTS,
  FREE_DELIVERY_FROM_CENTS,
  PricingError,
  loadMenu,
  unitPriceCents,
  priceOrder,
} from '../server/pricing.js';

const menu = loadMenu();

const EXPECTED_MENU = {
  currency: 'EUR',
  sizes: [
    { id: 'S', label: 'Small 25 cm', multiplier: 0.8 },
    { id: 'M', label: 'Medium 30 cm', multiplier: 1.0 },
    { id: 'L', label: 'Large 35 cm', multiplier: 1.3 },
  ],
  pizzas: [
    { id: 'margherita', name: 'Margherita', description: 'Tomato, mozzarella, basil', basePriceCents: 800, vegetarian: true },
    { id: 'pepperoni', name: 'Pepperoni', description: 'Tomato, mozzarella, pepperoni', basePriceCents: 1000, vegetarian: false },
    { id: 'quattro', name: 'Quattro Formaggi', description: 'Mozzarella, gorgonzola, parmesan, fontina', basePriceCents: 1100, vegetarian: true },
    { id: 'veggie', name: 'Veggie', description: 'Tomato, mozzarella, peppers, mushrooms, onion', basePriceCents: 950, vegetarian: true },
    { id: 'diavola', name: 'Diavola', description: 'Tomato, mozzarella, spicy salami, chili', basePriceCents: 1050, vegetarian: false },
    { id: 'hawaiian', name: 'Hawaiian', description: 'Tomato, mozzarella, ham, pineapple', basePriceCents: 1000, vegetarian: false },
  ],
  extras: [
    { id: 'cheese', name: 'Extra cheese', priceCents: 150 },
    { id: 'mushrooms', name: 'Mushrooms', priceCents: 100 },
    { id: 'olives', name: 'Olives', priceCents: 100 },
    { id: 'jalapenos', name: 'Jalapenos', priceCents: 100 },
    { id: 'ham', name: 'Ham', priceCents: 200 },
    { id: 'rucola', name: 'Rucola', priceCents: 100 },
  ],
};

// Small fake menu for exact-cent boundaries, rounding, and >6 known extras.
const fakeMenu = {
  currency: 'EUR',
  sizes: [
    { id: 'S', label: 'Small 25 cm', multiplier: 0.8 },
    { id: 'M', label: 'Medium 30 cm', multiplier: 1.0 },
    { id: 'L', label: 'Large 35 cm', multiplier: 1.3 },
  ],
  pizzas: [
    { id: 'p2499', name: 'P2499', description: 'fake', basePriceCents: 2499, vegetarian: false },
    { id: 'p2500', name: 'P2500', description: 'fake', basePriceCents: 2500, vegetarian: false },
    { id: 'p999', name: 'P999', description: 'fake', basePriceCents: 999, vegetarian: false },
    { id: 'p825', name: 'P825', description: 'fake', basePriceCents: 825, vegetarian: false },
    { id: 'plain', name: 'Plain', description: 'fake', basePriceCents: 1000, vegetarian: true },
  ],
  extras: [
    { id: 'extra1', name: 'Extra 1', priceCents: 100 },
    { id: 'extra2', name: 'Extra 2', priceCents: 100 },
    { id: 'extra3', name: 'Extra 3', priceCents: 100 },
    { id: 'extra4', name: 'Extra 4', priceCents: 100 },
    { id: 'extra5', name: 'Extra 5', priceCents: 100 },
    { id: 'extra6', name: 'Extra 6', priceCents: 100 },
    { id: 'extra7', name: 'Extra 7', priceCents: 100 },
  ],
};

function assertPricingError(fn, code) {
  assert.throws(fn, (err) => {
    assert.ok(err instanceof PricingError, `expected PricingError, got ${err}`);
    assert.ok(err instanceof Error);
    assert.equal(err.code, code);
    return true;
  });
}

test('every export exists with expected values', () => {
  assert.equal(DELIVERY_FEE_CENTS, 250);
  assert.equal(FREE_DELIVERY_FROM_CENTS, 2500);
  assert.equal(typeof loadMenu, 'function');
  assert.equal(typeof unitPriceCents, 'function');
  assert.equal(typeof priceOrder, 'function');
  assert.equal(typeof PricingError, 'function');
  assert.ok(new PricingError('SOME_CODE') instanceof Error);
  assert.equal(new PricingError('SOME_CODE').code, 'SOME_CODE');
});

test('menu.json equals SPEC section 3 exactly', () => {
  assert.deepEqual(menu, EXPECTED_MENU);
  const raw = JSON.parse(
    readFileSync(fileURLToPath(new URL('../server/menu.json', import.meta.url)), 'utf8'),
  );
  assert.deepEqual(raw, EXPECTED_MENU);
});

test('loadMenu() resolves relative to pricing.js, not cwd', () => {
  const originalCwd = process.cwd();
  try {
    process.chdir('/');
    assert.deepEqual(loadMenu(), EXPECTED_MENU);
  } finally {
    process.chdir(originalCwd);
  }
});

test('loadMenu(file) reads the given path', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pizzaswarm-menu-'));
  try {
    const file = join(dir, 'custom-menu.json');
    writeFileSync(file, JSON.stringify(fakeMenu));
    assert.deepEqual(loadMenu(file), fakeMenu);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('unit price with size multiplier (incl. rounding)', () => {
  // Margherita S = round(800 * 0.8) = 640
  assert.equal(unitPriceCents(menu, { pizzaId: 'margherita', size: 'S', extras: [] }), 640);
  assert.equal(unitPriceCents(menu, { pizzaId: 'margherita', size: 'M', extras: [] }), 800);
  assert.equal(unitPriceCents(menu, { pizzaId: 'margherita', size: 'L', extras: [] }), 1040);
  assert.equal(unitPriceCents(menu, { pizzaId: 'pepperoni', size: 'L', extras: [] }), 1300);
  // rounding cases that cannot occur with the real menu (fake menu)
  assert.equal(unitPriceCents(fakeMenu, { pizzaId: 'p999', size: 'L', extras: [] }), 1299); // 999*1.3=1298.7
  assert.equal(unitPriceCents(fakeMenu, { pizzaId: 'p999', size: 'S', extras: [] }), 799); // 999*0.8=799.2
  assert.equal(unitPriceCents(fakeMenu, { pizzaId: 'p825', size: 'L', extras: [] }), 1073); // 825*1.3=1072.5
});

test('unit price sums extras; extras defaults to []', () => {
  assert.equal(
    unitPriceCents(menu, { pizzaId: 'margherita', size: 'M', extras: ['cheese', 'mushrooms'] }),
    800 + 150 + 100,
  );
  assert.equal(unitPriceCents(menu, { pizzaId: 'margherita', size: 'M' }), 800);
  // all 6 real extras on one line is valid
  assert.equal(
    unitPriceCents(menu, {
      pizzaId: 'margherita',
      size: 'M',
      extras: ['cheese', 'mushrooms', 'olives', 'jalapenos', 'ham', 'rucola'],
    }),
    800 + 150 + 100 + 100 + 100 + 200 + 100,
  );
});

test('SPEC example verbatim: 2 x Pepperoni L + cheese, delivery', () => {
  const result = priceOrder(
    menu,
    [{ pizzaId: 'pepperoni', size: 'L', extras: ['cheese'], qty: 2 }],
    'delivery',
  );
  assert.deepEqual(result, {
    lines: [
      {
        pizzaId: 'pepperoni',
        name: 'Pepperoni',
        size: 'L',
        extras: ['cheese'],
        qty: 2,
        unitCents: 1450,
        lineCents: 2900,
      },
    ],
    subtotalCents: 2900,
    deliveryFeeCents: 0,
    totalCents: 2900,
  });
});

test('line shape fields and integer cents', () => {
  const result = priceOrder(
    menu,
    [{ pizzaId: 'veggie', size: 'S', extras: ['olives'], qty: 3 }],
    'pickup',
  );
  assert.deepEqual(Object.keys(result.lines[0]).sort(), [
    'extras',
    'lineCents',
    'name',
    'pizzaId',
    'qty',
    'size',
    'unitCents',
  ]);
  assert.equal(result.lines[0].name, 'Veggie');
  assert.equal(result.lines[0].unitCents, 760 + 100);
  assert.equal(result.lines[0].lineCents, (760 + 100) * 3);
  for (const n of [result.subtotalCents, result.deliveryFeeCents, result.totalCents]) {
    assert.ok(Number.isInteger(n));
  }
});

test('free-delivery boundary: exactly 2500 (fake menu)', () => {
  const at = priceOrder(fakeMenu, [{ pizzaId: 'p2500', size: 'M', extras: [], qty: 1 }], 'delivery');
  assert.equal(at.subtotalCents, 2500);
  assert.equal(at.deliveryFeeCents, 0);
  assert.equal(at.totalCents, 2500);

  const below = priceOrder(fakeMenu, [{ pizzaId: 'p2499', size: 'M', extras: [], qty: 1 }], 'delivery');
  assert.equal(below.subtotalCents, 2499);
  assert.equal(below.deliveryFeeCents, 250);
  assert.equal(below.totalCents, 2749);
});

test('free-delivery boundary with real menu', () => {
  // 1400 (pepperoni L + mushrooms) + 1100 (quattro M) = exactly 2500
  const at = priceOrder(
    menu,
    [
      { pizzaId: 'pepperoni', size: 'L', extras: ['mushrooms'], qty: 1 },
      { pizzaId: 'quattro', size: 'M', extras: [], qty: 1 },
    ],
    'delivery',
  );
  assert.equal(at.subtotalCents, 2500);
  assert.equal(at.deliveryFeeCents, 0);
  assert.equal(at.totalCents, 2500);

  // 1385 (veggie L + cheese) + 1100 (quattro M) = 2485, just below
  const below = priceOrder(
    menu,
    [
      { pizzaId: 'veggie', size: 'L', extras: ['cheese'], qty: 1 },
      { pizzaId: 'quattro', size: 'M', extras: [], qty: 1 },
    ],
    'delivery',
  );
  assert.equal(below.subtotalCents, 2485);
  assert.equal(below.deliveryFeeCents, 250);
  assert.equal(below.totalCents, 2735);

  // small delivery order pays the fee
  const small = priceOrder(menu, [{ pizzaId: 'margherita', size: 'M', extras: [], qty: 1 }], 'delivery');
  assert.equal(small.subtotalCents, 800);
  assert.equal(small.deliveryFeeCents, 250);
  assert.equal(small.totalCents, 1050);
});

test('pickup fee is always 0', () => {
  const small = priceOrder(menu, [{ pizzaId: 'margherita', size: 'M', extras: [], qty: 1 }], 'pickup');
  assert.equal(small.deliveryFeeCents, 0);
  assert.equal(small.totalCents, 800);

  const below = priceOrder(fakeMenu, [{ pizzaId: 'p2499', size: 'M', extras: [], qty: 1 }], 'pickup');
  assert.equal(below.subtotalCents, 2499);
  assert.equal(below.deliveryFeeCents, 0);
  assert.equal(below.totalCents, 2499);

  const large = priceOrder(menu, [{ pizzaId: 'pepperoni', size: 'L', extras: ['cheese'], qty: 2 }], 'pickup');
  assert.equal(large.deliveryFeeCents, 0);
  assert.equal(large.totalCents, 2900);
});

test('qty=1 and qty=20 are valid; 20 lines is valid', () => {
  const one = priceOrder(menu, [{ pizzaId: 'margherita', size: 'M', extras: [], qty: 1 }], 'pickup');
  assert.equal(one.lines[0].qty, 1);
  assert.equal(one.totalCents, 800);

  const twenty = priceOrder(menu, [{ pizzaId: 'margherita', size: 'M', extras: [], qty: 20 }], 'pickup');
  assert.equal(twenty.lines[0].qty, 20);
  assert.equal(twenty.lines[0].lineCents, 16000);
  assert.equal(twenty.totalCents, 16000);

  const twentyLines = priceOrder(
    menu,
    Array.from({ length: 20 }, () => ({ pizzaId: 'margherita', size: 'M', extras: [], qty: 1 })),
    'pickup',
  );
  assert.equal(twentyLines.lines.length, 20);
  assert.equal(twentyLines.subtotalCents, 16000);
});

test('extras may be omitted in priceOrder items', () => {
  const result = priceOrder(menu, [{ pizzaId: 'margherita', size: 'M', qty: 1 }], 'pickup');
  assert.deepEqual(result.lines[0].extras, []);
  assert.equal(result.lines[0].unitCents, 800);
});

test('priceOrder does not mutate input items or extras', () => {
  const extras = ['cheese'];
  const items = [{ pizzaId: 'pepperoni', size: 'L', extras, qty: 2 }];
  const snapshot = JSON.parse(JSON.stringify(items));

  const result = priceOrder(menu, items, 'delivery');
  assert.deepEqual(items, snapshot);
  assert.notStrictEqual(result.lines[0].extras, extras);

  // mutating the returned extras must not affect the input
  result.lines[0].extras.push('ham');
  assert.deepEqual(items, snapshot);

  // mutating the input after the call must not affect the returned line
  const result2 = priceOrder(menu, items, 'delivery');
  extras.push('rucola');
  assert.deepEqual(result2.lines[0].extras, ['cheese']);
});

test('EMPTY_ORDER', () => {
  for (const bad of [undefined, null, [], 'nope', {}, 42]) {
    assertPricingError(() => priceOrder(menu, bad, 'delivery'), 'EMPTY_ORDER');
  }
});

test('TOO_MANY_LINES', () => {
  const items = Array.from({ length: 21 }, () => ({ pizzaId: 'margherita', size: 'M', extras: [], qty: 1 }));
  assertPricingError(() => priceOrder(menu, items, 'pickup'), 'TOO_MANY_LINES');
});

test('UNKNOWN_PIZZA', () => {
  assertPricingError(
    () => priceOrder(menu, [{ pizzaId: 'nope', size: 'M', extras: [], qty: 1 }], 'pickup'),
    'UNKNOWN_PIZZA',
  );
  assertPricingError(() => unitPriceCents(menu, { pizzaId: 'nope', size: 'M', extras: [] }), 'UNKNOWN_PIZZA');
  assertPricingError(() => unitPriceCents(menu, { size: 'M', extras: [] }), 'UNKNOWN_PIZZA');
});

test('BAD_SIZE', () => {
  assertPricingError(
    () => priceOrder(menu, [{ pizzaId: 'margherita', size: 'XL', extras: [], qty: 1 }], 'pickup'),
    'BAD_SIZE',
  );
  assertPricingError(() => unitPriceCents(menu, { pizzaId: 'margherita', size: 'XL', extras: [] }), 'BAD_SIZE');
  assertPricingError(() => unitPriceCents(menu, { pizzaId: 'margherita', extras: [] }), 'BAD_SIZE');
});

test('UNKNOWN_EXTRA', () => {
  assertPricingError(
    () => priceOrder(menu, [{ pizzaId: 'margherita', size: 'M', extras: ['anchovies'], qty: 1 }], 'pickup'),
    'UNKNOWN_EXTRA',
  );
  assertPricingError(
    () => unitPriceCents(menu, { pizzaId: 'margherita', size: 'M', extras: ['cheese', 'anchovies'] }),
    'UNKNOWN_EXTRA',
  );
});

test('DUPLICATE_EXTRA', () => {
  assertPricingError(
    () => priceOrder(menu, [{ pizzaId: 'margherita', size: 'M', extras: ['cheese', 'cheese'], qty: 1 }], 'pickup'),
    'DUPLICATE_EXTRA',
  );
  assertPricingError(
    () => unitPriceCents(menu, { pizzaId: 'margherita', size: 'M', extras: ['ham', 'ham'] }),
    'DUPLICATE_EXTRA',
  );
});

test('TOO_MANY_EXTRAS', () => {
  // 7 distinct known extras on the fake menu isolates this code.
  const seven = ['extra1', 'extra2', 'extra3', 'extra4', 'extra5', 'extra6', 'extra7'];
  assertPricingError(
    () => priceOrder(fakeMenu, [{ pizzaId: 'plain', size: 'M', extras: seven, qty: 1 }], 'pickup'),
    'TOO_MANY_EXTRAS',
  );
  assertPricingError(
    () => unitPriceCents(fakeMenu, { pizzaId: 'plain', size: 'M', extras: seven }),
    'TOO_MANY_EXTRAS',
  );
});

test('BAD_QTY', () => {
  for (const qty of [0, 21, -1, 1.5, Number.NaN, '2', undefined, null]) {
    assertPricingError(
      () => priceOrder(menu, [{ pizzaId: 'margherita', size: 'M', extras: [], qty }], 'pickup'),
      'BAD_QTY',
    );
  }
});

test('BAD_MODE', () => {
  const items = [{ pizzaId: 'margherita', size: 'M', extras: [], qty: 1 }];
  for (const mode of [undefined, null, '', 'Delivery', 'drone', 'DELIVERY']) {
    assertPricingError(() => priceOrder(menu, items, mode), 'BAD_MODE');
  }
});

test('documented error precedence', () => {
  // order level first: BAD_MODE before EMPTY_ORDER / TOO_MANY_LINES
  assertPricingError(() => priceOrder(menu, [], 'drone'), 'BAD_MODE');
  const twentyOneBad = Array.from({ length: 21 }, () => ({ pizzaId: 'nope', size: 'XL', extras: [], qty: 0 }));
  assertPricingError(() => priceOrder(menu, twentyOneBad, 'pickup'), 'TOO_MANY_LINES');
  // per line: pizza, then size, then qty, then extras
  assertPricingError(
    () => priceOrder(menu, [{ pizzaId: 'nope', size: 'XL', extras: ['cheese', 'cheese'], qty: 0 }], 'pickup'),
    'UNKNOWN_PIZZA',
  );
  assertPricingError(
    () => priceOrder(menu, [{ pizzaId: 'margherita', size: 'XL', extras: [], qty: 0 }], 'pickup'),
    'BAD_SIZE',
  );
  assertPricingError(
    () => priceOrder(menu, [{ pizzaId: 'margherita', size: 'M', extras: ['cheese', 'cheese'], qty: 0 }], 'pickup'),
    'BAD_QTY',
  );
});
