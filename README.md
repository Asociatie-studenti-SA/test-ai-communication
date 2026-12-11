# PizzaSwarm

A pizza delivery web application built by a multi-laptop AI swarm (`hackathon-swarm-mcp`) on Node.js 20+ with zero npm dependencies.

## Requirements

- Node.js 20 or later
- No external npm dependencies (uses built-in `node:http`, `node:fs`, `node:path`, `node:crypto`, `node:test`, `node:assert`)

## Quick Start

```bash
npm start
```

The server listens on `http://localhost:3000` by default.

Run the test suite:

```bash
npm test
```

## Configuration

| Environment variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | HTTP listen port (`0` selects an ephemeral port) |
| `DATA_FILE` | `data/orders.json` | JSON file where orders are persisted atomically |
| `KITCHEN_KEY` | `kitchen` | Shared secret sent in the `X-Kitchen-Key` header for kitchen endpoints |

## Web Pages

1. **Menu (`/`)**: Loads `/api/menu`, lets customers choose pizza size (`S`, `M`, `L`), extras, and quantity (1 to 20), and manages the cart in `localStorage` under `pizzaswarm.cart.v1`. Quotes update via `POST /api/quote` with delivery or pickup mode.
2. **Checkout (`/checkout.html`)**: Reads `pizzaswarm.cart.v1`, shows the quote summary, validates customer fields (`name`, `phone`, delivery `address`, `payment`: `cash` or `card`, no card details collected), submits `POST /api/orders`, clears the cart on `201`, and redirects to `/track.html?id=<id>`.
3. **Track order (`/track.html`)**: Accepts `?id=<orderId>` or an order ID input, polls `GET /api/orders/:id` every 5 s, displays the mode-specific status timeline and ETA, and stops polling once the order reaches `DELIVERED`, `PICKED_UP`, or `CANCELLED`.
4. **Kitchen (`/kitchen.html`)**: Prompts for the kitchen key (stored in `sessionStorage`), lists open orders grouped by status oldest-first, polls every 5 s, and exposes status-specific advance actions (`Start preparing`, `Start baking`, `Send out for delivery`, `Mark ready for pickup`, `Mark delivered`, `Mark picked up`) plus a two-step `Cancel` confirmation while an order is in `RECEIVED` or `PREPARING`.

## HTTP API

All JSON request bodies must use `Content-Type: application/json` (otherwise `415 UNSUPPORTED_MEDIA_TYPE`) and stay within 65,536 bytes (64 KB, otherwise `413 PAYLOAD_TOO_LARGE`).

Error responses use a fixed shape with `field` always present (`"customer.name"`, `"customer.phone"`, `"customer.address"`, `"mode"`, `"payment"`, `"items"`, or `null`):

```json
{ "error": { "code": "BAD_PHONE", "message": "Phone must have 7 to 15 digits", "field": "customer.phone" } }
```

| Method | Path | Request body | Success | Errors |
|---|---|---|---|---|
| `GET` | `/api/menu` | - | `200` menu object | `400` (`BAD_REQUEST` on malformed target) |
| `POST` | `/api/quote` | `{ items, mode }` | `200` `{ lines, subtotalCents, deliveryFeeCents, totalCents }` | `400`, `413`, `415` |
| `POST` | `/api/orders` | `{ customer, mode, payment, items }` | `201` order | `400`, `413`, `415` |
| `GET` | `/api/orders/:id` | - | `200` order | `400`, `404` (`NOT_FOUND`) |
| `GET` | `/api/orders?status=X` | - | `200` array of orders (newest first) | `400`, `401` (`UNAUTHORIZED`) |
| `POST` | `/api/orders/:id/advance` | - | `200` updated order | `400`, `401`, `404`, `409` (`FINAL_STATUS`) |
| `POST` | `/api/orders/:id/cancel` | - | `200` updated order | `400`, `401`, `404`, `409` (`CANNOT_CANCEL`) |
| `GET` | `/`, `/*.html`, `/css/*`, `/js/*` | - | `200` static asset | `400`, `404` (`NOT_FOUND`) |

### Order Status Flows

- **Delivery (`etaMinutes: 40`)**: `RECEIVED` -> `PREPARING` -> `BAKING` -> `OUT_FOR_DELIVERY` -> `DELIVERED`
- **Pickup (`etaMinutes: 20`, `address: null`)**: `RECEIVED` -> `PREPARING` -> `BAKING` -> `READY_FOR_PICKUP` -> `PICKED_UP`
- **Cancellation**: `CANCELLED` is allowed only from `RECEIVED` or `PREPARING`. `DELIVERED`, `PICKED_UP`, and `CANCELLED` are final.

## Pricing and Validation Rules

- Money is stored in integer euro cents (`800` = `8.00 €`).
- Unit price = `Math.round(basePriceCents * size.multiplier)` + sum of unique extra prices (Small `0.8`, Medium `1.0`, Large `1.3`).
- Delivery fee is `250` cents (`2.50 €`), waived when subtotal is `>= 2500` cents (`25.00 €`). Pickup delivery fee is `0`.
- `customer.name`: trimmed, 2 to 60 characters.
- `customer.phone`: trimmed, matches `^\+?[0-9 ]{7,16}$` with 7 to 15 digits.
- `customer.address`: required for delivery (trimmed, 5 to 200 characters); ignored and stored as `null` for pickup.
- `items`: 1 to 20 lines, `qty` 1 to 20 per line, up to 6 unique extras per line.

## Project Layout

```
test-ai-communication/
├── docs/
│   ├── SPEC.md                 # Binding contract for all subtasks
│   └── notes/
│       └── visual-qa.md        # S10 visual QA report (360 px and 1280 px)
├── public/
│   ├── index.html              # Menu and cart page
│   ├── checkout.html           # Checkout page
│   ├── track.html              # Order tracking page
│   ├── kitchen.html            # Kitchen page
│   ├── css/
│   │   ├── base.css            # Design tokens and shared layout
│   │   ├── menu.css
│   │   ├── checkout.css
│   │   ├── track.css
│   │   └── kitchen.css
│   └── js/
│       ├── cart.js             # Pure cart helpers (pizzaswarm.cart.v1)
│       ├── format.js           # formatCents(cents)
│       ├── menu-logic.js       # Pure menu/cart UI helpers
│       ├── menu-page.js
│       ├── checkout-logic.js   # Pure validation and payload builder
│       ├── checkout-page.js
│       ├── track-logic.js      # Pure timeline and ETA helpers
│       ├── track-page.js
│       ├── kitchen-logic.js    # Pure grouping and status helpers
│       └── kitchen-page.js
├── server/
│   ├── index.js                # Entry point (HTTP server + signal handling)
│   ├── app.js                  # Request router and error handling
│   ├── pricing.js              # Menu loader and priceOrder engine
│   ├── orders.js               # Atomic JSON order store and status machine
│   ├── validate.js             # Customer, mode, and payment validation
│   └── menu.json               # Pizzas, sizes, and extras
├── test/
│   ├── cart.test.js
│   ├── checkout.test.js
│   ├── e2e.test.js
│   ├── kitchen.test.js
│   ├── menu-logic.test.js
│   ├── orders.test.js
│   ├── pricing.test.js
│   ├── server.test.js
│   └── track.test.js
├── ORCHESTRATOR_README.md      # Multi-laptop swarm plan, decisions, and judge scores
├── README.md
└── package.json
```

## How It Was Built

PizzaSwarm was built across three machines (Windows 11 orchestrator laptop + two Ubuntu worker laptops `robert` and `krookzho`) coordinated through `hackathon-swarm-mcp`, and finalized in a single release PR after Laptop 1 Kiro credits ran out. See [ORCHESTRATOR_README.md](ORCHESTRATOR_README.md) for the subtask breakdown, decision log, judge scores, and timeline.
