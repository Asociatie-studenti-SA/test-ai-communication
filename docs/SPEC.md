# PizzaSwarm: shared spec (contract for all subtasks)

Written by the orchestrator. Every subtask builds against THIS file, so subtasks can run in parallel.
If something here is wrong or missing, ask the orchestrator (`ask_decision`); do not invent a different contract.

## 1. Stack

- Node.js 20+ only. **No npm dependencies** (runtime or dev). Use `node:http`, `node:fs`, `node:path`, `node:crypto`, `node:test`, `node:assert`.
- ES modules everywhere (`package.json` has `"type": "module"`). Browser code uses `<script type="module">`.
- Plain HTML + CSS + vanilla JS in the browser. No build step, no frameworks, no CDNs.
- Tests: `node --test` (auto-discovers `test/**/*.test.js`). Every subtask adds its own test file.
- Money is **integer euro cents** everywhere (`800` = 8.00 EUR). Never use floats for money.

## 2. File ownership

| Path | Subtask |
|---|---|
| `server/menu.json`, `server/pricing.js`, `test/pricing.test.js` | S1 |
| `server/orders.js`, `test/orders.test.js` | S2 |
| `server/app.js`, `server/index.js`, `server/validate.js`, `test/server.test.js` | S3 |
| `public/index.html`, `public/css/base.css`, `public/css/menu.css`, `public/js/cart.js`, `public/js/format.js`, `public/js/menu-page.js`, `test/cart.test.js` | S4 |
| `public/checkout.html`, `public/css/checkout.css`, `public/js/checkout-logic.js`, `public/js/checkout-page.js`, `test/checkout.test.js` | S5 |
| `public/track.html`, `public/css/track.css`, `public/js/track-logic.js`, `public/js/track-page.js`, `test/track.test.js` | S6 |
| `public/kitchen.html`, `public/css/kitchen.css`, `public/js/kitchen-logic.js`, `public/js/kitchen-page.js`, `test/kitchen.test.js` | S7 |
| `test/e2e.test.js`, `README.md` | S8 |
| `package.json`, `docs/SPEC.md`, `ORCHESTRATOR_README.md`, `.gitignore` | orchestrator |

Touch only your own files. `*-logic.js` files are pure (no DOM, no `fetch`, no imports from other subtasks' files) so they test in Node.
`*-page.js` files wire the DOM and call the API with `fetch`.

## 3. Menu (`server/menu.json`, S1)

```json
{
  "currency": "EUR",
  "sizes": [
    { "id": "S", "label": "Small 25 cm", "multiplier": 0.8 },
    { "id": "M", "label": "Medium 30 cm", "multiplier": 1.0 },
    { "id": "L", "label": "Large 35 cm", "multiplier": 1.3 }
  ],
  "pizzas": [
    { "id": "margherita", "name": "Margherita", "description": "Tomato, mozzarella, basil", "basePriceCents": 800, "vegetarian": true },
    { "id": "pepperoni", "name": "Pepperoni", "description": "Tomato, mozzarella, pepperoni", "basePriceCents": 1000, "vegetarian": false },
    { "id": "quattro", "name": "Quattro Formaggi", "description": "Mozzarella, gorgonzola, parmesan, fontina", "basePriceCents": 1100, "vegetarian": true },
    { "id": "veggie", "name": "Veggie", "description": "Tomato, mozzarella, peppers, mushrooms, onion", "basePriceCents": 950, "vegetarian": true },
    { "id": "diavola", "name": "Diavola", "description": "Tomato, mozzarella, spicy salami, chili", "basePriceCents": 1050, "vegetarian": false },
    { "id": "hawaiian", "name": "Hawaiian", "description": "Tomato, mozzarella, ham, pineapple", "basePriceCents": 1000, "vegetarian": false }
  ],
  "extras": [
    { "id": "cheese", "name": "Extra cheese", "priceCents": 150 },
    { "id": "mushrooms", "name": "Mushrooms", "priceCents": 100 },
    { "id": "olives", "name": "Olives", "priceCents": 100 },
    { "id": "jalapenos", "name": "Jalapenos", "priceCents": 100 },
    { "id": "ham", "name": "Ham", "priceCents": 200 },
    { "id": "rucola", "name": "Rucola", "priceCents": 100 }
  ]
}
```

## 4. Pricing rules (`server/pricing.js`, S1)

- Unit price = `Math.round(basePriceCents * size.multiplier) + sum(extra priceCents)`.
- Line = unit price x `qty`. `qty` is an integer 1..20. At most 20 lines per order. Extras: unique ids, at most 6.
- Subtotal = sum of lines.
- Delivery fee: mode `"delivery"`: `250`, but `0` when subtotal >= `2500`. Mode `"pickup"`: `0`.
- Total = subtotal + delivery fee.

Exports:

```js
export const DELIVERY_FEE_CENTS = 250;
export const FREE_DELIVERY_FROM_CENTS = 2500;
export function loadMenu(file?)            // reads server/menu.json by default, returns the object
export function unitPriceCents(menu, { pizzaId, size, extras })
export function priceOrder(menu, items, mode)
//  items: [{ pizzaId, size, extras: [], qty }], mode: "delivery" | "pickup"
//  returns { lines: [{ pizzaId, name, size, extras, qty, unitCents, lineCents }], subtotalCents, deliveryFeeCents, totalCents }
export class PricingError extends Error     // .code is one of:
//  EMPTY_ORDER, TOO_MANY_LINES, UNKNOWN_PIZZA, BAD_SIZE, UNKNOWN_EXTRA, DUPLICATE_EXTRA, TOO_MANY_EXTRAS, BAD_QTY, BAD_MODE
```

Example: 2 x Pepperoni L + cheese = 2 x (1300 + 150) = 2900, delivery fee 0, total 2900.

## 5. Orders (`server/orders.js`, S2)

Statuses by mode:

| Mode | Flow |
|---|---|
| delivery | `RECEIVED` -> `PREPARING` -> `BAKING` -> `OUT_FOR_DELIVERY` -> `DELIVERED` |
| pickup | `RECEIVED` -> `PREPARING` -> `BAKING` -> `READY_FOR_PICKUP` -> `PICKED_UP` |

`CANCELLED` is allowed only from `RECEIVED` or `PREPARING`. `DELIVERED`, `PICKED_UP`, `CANCELLED` are final.

Order object:

```json
{
  "id": "PZ-7K3QX2",
  "createdAt": "2026-12-11T18:00:00.000Z",
  "updatedAt": "2026-12-11T18:00:00.000Z",
  "status": "RECEIVED",
  "history": [{ "status": "RECEIVED", "at": "2026-12-11T18:00:00.000Z" }],
  "customer": { "name": "Ana Pop", "phone": "+40 712 345 678", "address": "Str. Lunga 5, Brasov" },
  "mode": "delivery",
  "payment": "cash",
  "lines": [ /* priceOrder lines */ ],
  "subtotalCents": 2900, "deliveryFeeCents": 0, "totalCents": 2900,
  "etaMinutes": 40
}
```

- id: `PZ-` + 6 chars from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (crypto random, retry on collision).
- `etaMinutes`: 40 for delivery, 20 for pickup. `address` is `null` for pickup.

Exports:

```js
export const STATUSES = { delivery: [...], pickup: [...] }; export const FINAL = [...];
export function createOrderStore({ file = null, now = () => new Date() } = {})
//  file null = memory only. Otherwise load on create, persist after each change.
//  Persist atomically (write file.tmp, then rename) and serialize writes (one at a time).
//  store.create({ customer, mode, payment, priced })   -> order   (priced = priceOrder result)
//  store.get(id)                                        -> order | null
//  store.list({ status } = {})                          -> orders, newest first
//  store.advance(id)                                    -> order   (next status for its mode)
//  store.cancel(id)                                     -> order
//  All mutating methods are async. Errors: OrderError with .code NOT_FOUND | FINAL_STATUS | CANNOT_CANCEL
```

## 6. Validation (`server/validate.js`, S3; the checkout page repeats the same rules)

| Field | Rule |
|---|---|
| `customer.name` | trimmed, 2..60 chars |
| `customer.phone` | matches `^\+?[0-9 ]{7,16}$` after trim, with 7..15 digits |
| `customer.address` | required for delivery, trimmed, 5..200 chars; ignored for pickup |
| `mode` | `"delivery"` or `"pickup"` |
| `payment` | `"cash"` or `"card"` (card is fake: no card data is ever sent) |
| `items` | see pricing rules |

## 7. HTTP API (`server/app.js`, S3)

`createApp({ menu, store, kitchenKey })` returns a `node:http` request handler; `server/index.js` starts it on `PORT` (default 3000), data in `DATA_FILE` (default `data/orders.json`), kitchen key in `KITCHEN_KEY` (default `kitchen`).

| Method + path | Body | Success | Errors |
|---|---|---|---|
| `GET /api/menu` | - | 200 menu | - |
| `POST /api/quote` | `{ items, mode }` | 200 `priceOrder` result | 400 |
| `POST /api/orders` | `{ customer, mode, payment, items }` | 201 order | 400 |
| `GET /api/orders/:id` | - | 200 order | 404 |
| `GET /api/orders?status=X` | - | 200 `[order]` | 401 |
| `POST /api/orders/:id/advance` | - | 200 order | 401, 404, 409 |
| `POST /api/orders/:id/cancel` | - | 200 order | 401, 404, 409 |
| `GET /` and `/*.html`, `/css/*`, `/js/*` | - | static from `public/` | 404 |

- Kitchen routes need header `X-Kitchen-Key: <key>`, else 401.
- Error body: `{ "error": { "code": "BAD_PHONE", "message": "Phone must have 7 to 15 digits", "field": "customer.phone" } }`.
  Pricing errors use the `PricingError` code; validation codes: `BAD_JSON`, `BAD_NAME`, `BAD_PHONE`, `BAD_ADDRESS`, `BAD_MODE`, `BAD_PAYMENT`; 409 codes: `FINAL_STATUS`, `CANNOT_CANCEL`.
- JSON bodies only (`Content-Type: application/json`, else 415), max 64 KB (else 413).
- Static files: correct `Content-Type`, no path traversal outside `public/`.

## 8. Browser shared parts

Header on every page (same markup):

```html
<header class="site-header">
  <a class="brand" href="/">PizzaSwarm</a>
  <nav><a href="/">Menu</a><a href="/checkout.html">Checkout <span class="cart-count" data-cart-count>0</span></a><a href="/track.html">Track order</a></nav>
</header>
```

Each page links `/css/base.css` (S4) then its own css. `base.css` defines: `--color-primary: #c0392b; --color-bg: #fffaf3; --color-text: #2d2d2d; --radius: 10px; --space: 1rem;`, the header, buttons (`.btn`, `.btn-primary`), cards (`.card`), form fields, and a responsive layout (works at 360 px and 1280 px).

Cart in `localStorage`, key `pizzaswarm.cart.v1`:

```json
{ "mode": "delivery", "items": [{ "pizzaId": "pepperoni", "size": "L", "extras": ["cheese"], "qty": 2 }] }
```

`public/js/cart.js` (S4), pure, returns new objects (never mutates):
`emptyCart()`, `loadCart(storage)`, `saveCart(cart, storage)`, `addItem(cart, item)` (same pizza + size + sorted extras merge qty, max 20), `removeItem(cart, index)`, `setQty(cart, index, qty)`, `setMode(cart, mode)`, `clearCart(storage)`, `itemCount(cart)`.
`public/js/format.js` (S4): `formatCents(cents)` -> `"29.00 €"`.
Pages other than S4 read the cart through `localStorage` directly with the key and shape above, so they do not depend on S4's files for their tests.

Pages:

| Page | Must do |
|---|---|
| `index.html` (S4) | menu grid from `GET /api/menu`; per pizza: size select, extras checkboxes, qty, "Add to cart"; cart panel: lines, qty change, remove, delivery/pickup toggle, totals from `POST /api/quote`, "Go to checkout" |
| `checkout.html` (S5) | read cart; form name, phone, address (hidden for pickup), payment cash/card; show quote; client validation with the rules in section 6; `POST /api/orders`; on 201 clear cart and go to `/track.html?id=<id>`; on 400 show the field error |
| `track.html` (S6) | order id from `?id=` or an input; `GET /api/orders/:id` every 5 s; step timeline for the order's mode with the current step marked; ETA; stop polling at a final status; clear "not found" message |
| `kitchen.html` (S7) | ask for the kitchen key (keep in `sessionStorage`); list open orders grouped by status, oldest first; "Advance" and "Cancel" buttons (Cancel only where allowed); refresh every 5 s; show 401 clearly |

## 9. Done means

`npm start` serves the app on http://localhost:3000 and `npm test` passes on a clean clone. Every page works at 360 px and 1280 px.
