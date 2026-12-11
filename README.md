# PizzaSwarm

A pizza delivery web app with a menu, cart, checkout, live order tracking, and a kitchen management page. No build step, no npm dependencies — just Node.js and plain HTML/CSS/JS.

Built by a multi-laptop AI swarm. See [ORCHESTRATOR_README.md](ORCHESTRATOR_README.md) for how that worked.

---

## Requirements

- **Node.js 20 or later** (`node --version` to check)
- No other dependencies — nothing to install

---

## Run the app

```sh
npm start
```

Opens on **http://localhost:3000** by default.

## Run the tests

```sh
npm test
```

Uses `node --test` and auto-discovers every `test/**/*.test.js` file. No setup needed.

---

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Port the HTTP server listens on |
| `DATA_FILE` | `data/orders.json` | Path to the JSON file where orders are persisted |
| `KITCHEN_KEY` | `kitchen` | Secret key required by the kitchen API routes |

Example — run on port 8080, store orders in `/tmp/orders.json`, custom kitchen key:

```sh
PORT=8080 DATA_FILE=/tmp/orders.json KITCHEN_KEY=mysecret npm start
```

---

## The four pages

### `/` — Menu

Browse the menu. Each pizza shows its name, description, and vegetarian badge. Pick a size (Small 25 cm, Medium 30 cm, Large 35 cm), choose extras, set a quantity, and click **Add to cart**. The cart panel on the right shows all items, lets you change quantities or remove items, toggle delivery/pickup, and displays a live price quote. Click **Go to checkout** when ready.

### `/checkout.html` — Checkout

Review your order, enter your name, phone, and (for delivery) your address, pick cash or card payment, then click **Place order**. Field errors appear inline. On success the cart is cleared and you land on the tracking page for your new order.

### `/track.html` — Track order

Enter an order ID (or arrive here from checkout with `?id=PZ-XXXXXX`). The page polls for status every 5 seconds and shows a step timeline with the current step highlighted. The ETA is shown until the order reaches a final status, at which point polling stops.

### `/kitchen.html` — Kitchen

Staff page. The page asks for the kitchen key on first visit and stores it in `sessionStorage`. Open orders are grouped by status, oldest first. Use **Advance** to move an order to its next status and **Cancel** to cancel it (only while in `RECEIVED` or `PREPARING`). The list refreshes every 5 seconds. A wrong kitchen key shows a 401 error clearly.

---

## API reference

All request and response bodies are JSON. Errors use the shape `{ "error": { "code": "...", "message": "...", "field": "..." } }`.

Kitchen routes require the header `X-Kitchen-Key: <key>`.

| Method | Path | Request body | Success | Error codes |
|---|---|---|---|---|
| `GET` | `/api/menu` | — | `200` menu object | — |
| `POST` | `/api/quote` | `{ items, mode }` | `200` price breakdown | `400` (pricing errors) |
| `POST` | `/api/orders` | `{ customer, mode, payment, items }` | `201` order | `400` (validation / pricing errors) |
| `GET` | `/api/orders/:id` | — | `200` order | `404` |
| `GET` | `/api/orders?status=X` | — | `200` array of orders | `401` (missing/wrong key) |
| `POST` | `/api/orders/:id/advance` | — | `200` updated order | `401`, `404`, `409` (`FINAL_STATUS`) |
| `POST` | `/api/orders/:id/cancel` | — | `200` updated order | `401`, `404`, `409` (`CANNOT_CANCEL`) |
| `GET` | `/`, `/*.html`, `/css/*`, `/js/*` | — | `200` static file | `404` |

**`POST /api/orders` body shape:**

```json
{
  "customer": {
    "name": "Ana Pop",
    "phone": "+40 712 345 678",
    "address": "Str. Lunga 5, Brasov"
  },
  "mode": "delivery",
  "payment": "cash",
  "items": [
    { "pizzaId": "pepperoni", "size": "L", "extras": ["cheese"], "qty": 2 }
  ]
}
```

**Order response shape:**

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
  "lines": [ ... ],
  "subtotalCents": 2900,
  "deliveryFeeCents": 0,
  "totalCents": 2900,
  "etaMinutes": 40
}
```

**Order status flows:**

- Delivery: `RECEIVED` → `PREPARING` → `BAKING` → `OUT_FOR_DELIVERY` → `DELIVERED`
- Pickup: `RECEIVED` → `PREPARING` → `BAKING` → `READY_FOR_PICKUP` → `PICKED_UP`
- `CANCELLED` is reachable from `RECEIVED` or `PREPARING` only.

---

## Pricing

Money is in integer euro cents throughout. `800` = 8.00 EUR.

- Unit price = `Math.round(basePriceCents × size.multiplier)` + sum of extra prices
- Delivery fee = **2.50 EUR** (250 cents), waived when the subtotal is 25.00 EUR (2500 cents) or more
- Pickup is always free

Sizes and their multipliers: Small 0.8 ×, Medium 1.0 ×, Large 1.3 ×.

---

## Validation rules (checkout and API)

| Field | Rule |
|---|---|
| `customer.name` | 2–60 characters after trimming |
| `customer.phone` | matches `^\+?[0-9 ]{7,16}$`, with 7–15 digits |
| `customer.address` | required for delivery, 5–200 characters; ignored for pickup |
| `mode` | `"delivery"` or `"pickup"` |
| `payment` | `"cash"` or `"card"` (card is accepted but no card data is collected) |
| `items` | 1–20 lines, each with qty 1–20, up to 6 unique extras per line |

---

## Project layout

```
pizzaswarm/
├── server/
│   ├── index.js          # entry point — starts HTTP server
│   ├── app.js            # request handler (createApp)
│   ├── pricing.js        # menu loading, unit price, priceOrder
│   ├── orders.js         # order store and status machine
│   ├── validate.js       # input validation
│   └── menu.json         # pizzas, sizes, extras
├── public/
│   ├── index.html        # menu + cart page
│   ├── checkout.html     # checkout page
│   ├── track.html        # order tracking page
│   ├── kitchen.html      # kitchen management page
│   ├── css/
│   │   ├── base.css      # shared styles, design tokens, responsive layout
│   │   ├── checkout.css
│   │   ├── track.css
│   │   └── kitchen.css
│   └── js/
│       ├── cart.js           # pure cart logic (localStorage)
│       ├── format.js         # formatCents(cents) → "8.00 €"
│       ├── menu-page.js      # menu page wiring
│       ├── checkout-logic.js # pure checkout validation and payload building
│       ├── checkout-page.js  # checkout page wiring
│       ├── track-logic.js    # pure tracking helpers
│       ├── track-page.js     # tracking page wiring
│       ├── kitchen-logic.js  # pure kitchen helpers
│       └── kitchen-page.js   # kitchen page wiring
├── test/
│   ├── pricing.test.js
│   ├── orders.test.js
│   ├── checkout.test.js
│   ├── track.test.js
│   ├── kitchen.test.js
│   ├── cart.test.js
│   ├── server.test.js
│   └── e2e.test.js
├── docs/
│   └── SPEC.md           # binding contract all subtasks built against
├── package.json
└── ORCHESTRATOR_README.md
```

---

## How it was built

PizzaSwarm was built entirely by a multi-laptop AI swarm. One orchestrator agent planned the work, split it into eight subtasks, and had parallel worker agents build each part simultaneously on separate machines. Each agent worked in its own git worktree, ran the tests, opened a PR, and had its output scored by a five-judge panel before merging.

The full story — task breakdown, decision log, judge scores, and pipeline design — is in [ORCHESTRATOR_README.md](ORCHESTRATOR_README.md).
