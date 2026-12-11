# Visual QA report (S10, TASK-7aa454d7)

Scope: the four pages (`/`, `/checkout.html`, `/track.html`, `/kitchen.html`) of the merged app, at 360x800 and 1280x900, in delivery and pickup mode.

## How this was tested

- Integration branch, local only, never pushed: `origin/main` (7688bc4, S1, S2, S5) plus `origin/backend/TASK-85c9110b` (S3 server), `origin/frontend/TASK-11e2a6dc` (S4 menu), `origin/backend/TASK-51d720af` (S6 track) and `origin/frontend/TASK-d4fa0f0f` (S7 kitchen).
- `npm test` on that merge: 219 tests, 219 pass, 0 fail.
- Server: `PORT=3917 DATA_FILE=<temp file> node server/index.js`, kitchen key `kitchen`.
- Orders placed through `POST /api/orders`:
  - delivery, 2 x Pepperoni L + cheese and 1 x Quattro M with all 6 extras, total 47.50 EUR, advanced to `OUT_FOR_DELIVERY`;
  - pickup, 1 x Margherita S, 6.40 EUR, advanced to `PREPARING`;
  - delivery, 1 x Veggie S, 10.10 EUR, left in `RECEIVED`.
- Browser: headless Google Chrome 158 driven through the DevTools protocol. Each page was loaded at 360x800 (mobile emulation) and 1280x900, and a full-page screenshot was taken.
- Screenshot scenarios (each at both sizes):
  - `/`: empty cart, delivery cart, pickup cart.
  - `/checkout.html`: delivery cart (free delivery), delivery cart with a 2.50 EUR fee, pickup cart, empty cart, submit with empty fields.
  - `/track.html`: delivery order, pickup order, unknown id, no id.
  - `/kitchen.html`: no key, wrong key (401), key `kitchen` with three open orders.
- Every screenshot was inspected by eye. A script also measured horizontal overflow and interactive elements smaller than 44x44 px.
- Not tested: clicking Advance/Cancel in the kitchen, the 5 s polling refresh, final and cancelled states, keyboard navigation, screen readers.
- Screenshots and the test scripts are not committed.

## Merge conflicts

None. `git merge --no-edit` of the four branches onto `origin/main` completed without conflicts. The only overlap is intended: `checkout.css` repeats base rules (see Checkout, problem 1).

## Console errors

No uncaught exceptions, no `console.error`, no `console.warn` on any page in any scenario. Two expected browser log lines appeared, both caused by the scenario and handled by the page with a visible message:

| Page | Scenario | Log line |
|---|---|---|
| `/track.html?id=PZ-NOPE22` | unknown order id | `Failed to load resource: 404 /api/orders/PZ-NOPE22` |
| `/kitchen.html` | wrong key | `Failed to load resource: 401 /api/orders` |

No horizontal scrolling at 360 px on any page (document width 360).

## Problems that affect every page

| What | Where | Severity | Suggested fix |
|---|---|---|---|
| The count badge touches the "Checkout" label: no gap between the text and the red circle. | `.site-header nav` `.cart-count`, all pages, both sizes | Low | Add `margin-left: 0.35rem` to `.cart-count`. |
| No active-page indicator: nothing marks the current page in the nav. | `.site-header nav a`, all pages | Low | Add `aria-current="page"` to the current link and style it (bold or underline). |
| At 1280 px the header spans the full width (brand at x=16, "Track order" ends near x=1256) while page content sits in narrower containers: menu 80..1200, checkout 106..1174, track 272..1008, kitchen 16..1264. Left edges do not line up between header and content or between pages. | `.site-header` vs `main`, `.checkout-main`, `.track-page`, `.kitchen-main` | Low | Give the header an inner wrapper with the same max-width as `main` (72rem). Use one container width for all pages, or document the exception. |
| At 360 px the header uses 98 px of the 800 px viewport: brand on one row, nav on a second row. The brand link is 119x30 px, under 44 px high. | `.site-header`, all pages at 360 | Low | Keep brand and nav on one row at 360 (smaller gap), or give the brand `min-height: 44px`. |

## Page 1: Menu `/`

Checked: 360 and 1280, empty cart, delivery cart (3 lines, free delivery), pickup cart (same 3 lines).

Page height: 360 px wide 5,256 px empty and 5,730 px with a delivery cart. 1280 px wide 2,547 px.

| # | What | Where | Severity | Suggested fix |
|---|---|---|---|---|
| 1 | Cart is about 5,000 px below the first pizza at 360 px. After "Add to cart" the user sees no total or cart summary. The only shortcut is the small "View cart" link at the top. | `#cart-panel` after the 6 pizza cards, 360 px | Medium | Add a sticky bottom bar at 360 px ("3 items, 53.90 EUR, View cart"), or move the cart panel above the grid. |
| 2 | The "View cart" link renders in the browser-default blue with underline (~16 px bold, 44 px high). `base.css` sets no link colour, so it clashes with the red/brown palette. It also starts at x=16 while the "Menu" heading starts at x=8. | `.view-cart-link a`, 360 px | Low | Style it as `.btn` or give links `color: var(--color-primary)` in `base.css`. |
| 3 | Content padding is 8 px at 360 px (`main` padding is `--space / 2` below 640 px) while the header has 16 px. Brand at x=16, "Menu" h1 and cards at x=8. | `base.css` `main` rule in `@media (max-width: 640px)`, 360 px | Low | Use `padding: var(--space)` for `main` at 360, or reduce the header padding to match. |
| 4 | Each pizza card shows all 6 extras as a permanently open list (about 6 x 48 px = 290 px of the 780 px card). Six cards give the 5,256 px page. | `.pizza-card fieldset` (Extras), 360 and 1280 | Medium | Collapse extras in a `<details>` ("Extras (0)") or show them as wrapping chips (3 per row at 360). |
| 5 | Cards in one row do not line up. Cards with a "Vegetarian" badge push the Size select down: at 1280 the Margherita Size select is at y=282 and the Pepperoni one at y=256. "Add to cart" sits mid-card with about 65 px empty space below it on Pepperoni. | `.pizza-card`, 1280 | Low | Reserve the badge row height on every card, make the card a flex column and put `margin-top: auto` on the Add button. |
| 6 | The price on each card is the Small price (Margherita 6.40 EUR, Pepperoni 8.00 EUR) with no label, because the size select defaults to "Small 25 cm". The spec base prices are 8.00 and 10.00 EUR (Medium). | `.pizza-card .price`, default size select | Low | Preselect Medium, or label the price "from 6.40 EUR". |
| 7 | Cart quantity inputs look different from the menu quantity input: square corners, ~13 px digits, 72x44 px, next to the 16 px rounded inputs in the cards. | `.cart-line-qty input` (`width: 4.5rem`), 360 and 1280 | Low | Reuse the shared field style (radius `var(--radius)`, 1rem font) on the cart qty input. |
| 8 | In pickup mode the totals still show a "Delivery fee 0.00 EUR" row. | `#cart-panel` totals, pickup cart | Low | Hide the row in pickup mode, or print "Pickup: no fee". |
| 9 | At 1280 px the cart is a narrow 360 px column. A line with 6 extras wraps to 4 lines of small (about 12 px) text ("Medium 30 cm, Extra cheese, Ham, Jalapenos, Mushrooms, Olives, Rucola"). | `.cart-line` description, 1280 | Low | Use 0.9rem text and show extras on their own line. |

Verdict: usable and consistent at both sizes, with no overflow. The cart is hard to find on mobile (problem 1) and the page is very long (problems 1 and 4). Fix those two first.

## Page 2: Checkout `/checkout.html`

Checked: 360 and 1280, delivery with a 3-line cart (free delivery), delivery with a 1-line cart (fee 2.50 EUR, total 8.90 EUR), pickup with a 3-line cart (address field hidden), empty cart, and submit with empty fields (three field errors).

| # | What | Where | Severity | Suggested fix |
|---|---|---|---|---|
| 1 | At 360 px the header is centred (brand and nav centred) while Menu, Track and Kitchen are left-aligned. Cause: `checkout.css` lines 18-47 re-declare `.site-header` after `base.css`, and `align-items: center` there overrides the `align-items: flex-start` that `base.css` sets below 640 px. | `.site-header`, `checkout.css` | Medium | Delete the duplicated `.site-header`, `.brand`, `nav` and `body` blocks from `checkout.css` (base.css is always loaded first). |
| 2 | The Cash and Card radios are 13x13 px browser defaults with ~24 px high labels. Too small for touch at 360 px. | Payment `input[type=radio]`, both sizes | Medium | Apply the radio rule from `base.css` (`.field input[type=radio]`) to the payment group, or use `accent-color` plus 20 px size and `min-height: 44px` labels. |
| 3 | Input borders are very faint (about #e8ddd0 on white, contrast roughly 1.3:1), so the Name, Phone and Address fields are hard to see. The menu selects and the kitchen key field use darker borders. | `.field input`, `checkout.css` | Medium | Use a border of at least 3:1 against the card (about `#8a7a68`) in a single shared rule in `base.css`. |
| 4 | Validation shows red text below each field ("Name must be 2 to 60 characters", "Phone must have 7 to 15 digits", "Address must be 5 to 200 characters"), but the inputs themselves keep the normal border. There is no icon. | Invalid state, 360 | Low | Add a red border (2 px) on `[aria-invalid="true"]` inputs. |
| 5 | Pickup mode: the summary says "Mode: Pickup" but still lists "Delivery fee 0.00 EUR". Nothing tells the user where or when to collect. | Order summary, pickup, both sizes | Low | Hide the fee row for pickup and show "Pickup in about 20 min". |
| 6 | Summary lines are one plain sentence ("Pepperoni (L) + cheese x 2 - 29.00 EUR"). Size is a letter, extras are lowercase ids, and prices are not right-aligned, unlike the totals below. The menu cart writes "Large 35 cm, Extra cheese". The long Quattro line wraps to 3 lines at 360. | `.summary-lines li`, both sizes | Low | Show name and size label on the left and the price right-aligned; print extras as names on a second line. |
| 7 | At 1280 px the two cards end at y=581 and y=637 and the lower 260 px of the viewport is empty. The summary card does not stay in view when the form is long. | `.checkout-layout`, 1280 | Low | Optional: make the summary `position: sticky; top: 1rem`. |
| 8 | The order mode (delivery or pickup) cannot be changed on this page. The user must go back to the menu. | Order summary "Mode:" line | Low | Add a "Change" link to `/` or a mode toggle. |

Verdict: works at both sizes with correct fee and totals in both modes. Fix the header regression (problem 1) and the form control visibility (problems 2 and 3) before release.

## Page 3: Track `/track.html?id=<id>`

Checked: 360 and 1280 for the delivery order (`OUT_FOR_DELIVERY`, step 4 of 5), the pickup order (`PREPARING`, step 2 of 5), an unknown id, and no id. The timeline is vertical at 360 and horizontal at 1280; both mode flows show their own step names.

| # | What | Where | Severity | Suggested fix |
|---|---|---|---|---|
| 1 | The current step is a hollow ring with a pink halo (about 14 px). The pending steps are hollow grey rings of the same size. The difference is only colour and bold text, which a colour-blind user may miss. | `.timeline li.current` marker, both sizes | Medium | Make the current marker a filled dot with a ring, or add a "Now" label or `aria-current="step"` styling. |
| 2 | The "not found" message ("Order not found. Check the id (format PZ-XXXXXX) and try again.") is plain body text, with no red colour or icon. At 360 px it breaks inside the id as "PZ-" and "XXXXXX" on two lines. | `#track-message`, unknown id, 360 | Medium | Style it like an error (red, bold, border or icon) and use a non-breaking hyphen (`PZ&#8209;XXXXXX`). |
| 3 | At 360 px the "Order id" label sits left of the input (about 253 px wide) and the Track button wraps alone below it (77x44 px, left-aligned). Checkout stacks labels above inputs. | `.track-form`, 360 | Low | Stack label, input and a full-width button at 360, as checkout does. |
| 4 | The order card has about 40 px empty space above the "Order PZ-..." heading (card top y=358, heading y=412 at 360) against 17 px on the sides. | `.order-section` top padding, both sizes | Low | Remove the top margin of the first child (hidden `#cancelled-banner` and empty paragraphs). |
| 5 | The order details are only Name, Mode, Payment, Total. They omit the items, the delivery address and the pickup note. The payment value is lowercase ("cash", "card") while mode is capitalised ("Delivery"). | `.order-facts`, both sizes | Low | Show the order lines and the address (delivery) or "Pick up at the shop" (pickup), and capitalise the payment value. |
| 6 | Content is 48rem wide (x=272..1008 at 1280), narrower than the other pages, with a large empty area to both sides. | `.track-page`, 1280 | Low | Use the shared container width, or keep it narrow on purpose and note it. |

Verdict: the best page. Layout is clean at both sizes, the timeline adapts, ETA counts down, and both modes show the right steps. Improve the current-step marker and the not-found message.

## Page 4: Kitchen `/kitchen.html`

Checked: 360 and 1280 with no key, wrong key (red "401 - kitchen key invalid or missing" banner), and key `kitchen` with three orders (one delivery in Received, one pickup in Preparing, one delivery out for delivery). The groups are oldest-first and Cancel is present only for Received and Preparing.

| # | What | Where | Severity | Suggested fix |
|---|---|---|---|---|
| 1 | At 1280 px every order card is a single 405 px column on the left. About 840 px (65 percent) of the row is empty to the right of each card, and the 3 groups stack to a page 1,575 px tall. | `.kitchen-main` order lists, 1280 | Medium | Lay the cards out as a grid (`repeat(auto-fill, minmax(320px, 1fr))`) or as one column per status. |
| 2 | After the key is accepted the key panel stays at full size and takes 200 px of the first 800 px at 360 px (y=180..377), pushing the first order down. | `.kitchen-key` card, 360 | Low | Collapse it to "Key set (change)" once accepted. |
| 3 | The mode and status are printed in lower case ("delivery - Received", "pickup - Preparing") and repeat the heading above. The created time is "12/11/2026, 7:12:53 PM" in US order, which can be read as 12 November or 11 December. | Order card meta lines, both sizes | Low | Show a mode badge ("Delivery", "Pickup") and a time such as "19:12" or the existing "Waiting 3 min". |
| 4 | Item lines glue the extras onto the name with no separator: "Pepperoni (L) cheese x2 29.00 EUR". Checkout prints "+ cheese". | Order card item list, both sizes | Low | Use the same line formatter as checkout (name, size label, "+ extras"), price right-aligned. |
| 5 | The kitchen key input is 193x42 px at 360 px, under 44 px. The help text mentions "(sessionStorage)", which a kitchen user does not need. The "Kitchen" heading is red while the h1 on the other pages is dark. | `.kitchen-key input`, help text, `.kitchen-main h1` | Low | `min-height: 44px`, shorten the help text to "Staff only", and use the default h1 colour. |
| 6 | At 360 px Advance and Cancel are full-width stacked buttons (about 48 px high), which is good, but Cancel (outline, dark red text) sits directly under the main action with 12 px between them, a risk for mis-taps on a destructive action. | `.order-actions`, 360 | Low | Increase the gap to at least 16 px, or add a confirm step for Cancel. |

Verdict: functional and readable at 360 px with a good stacked-button layout; the 401 state is clear. The 1280 px layout wastes two thirds of the screen and should use a grid before it is used on a kitchen display.

## Summary

| Page | 360 px | 1280 px | Delivery | Pickup | Verdict |
|---|---|---|---|---|---|
| `/` | usable, very long, cart far below | good | ok | ok (fee row stays) | Fix the mobile cart access |
| `/checkout.html` | header centred, small radios | good | ok | ok (fee row stays) | Fix header, radios, borders |
| `/track.html` | good | good | ok | ok | Fix current-step marker, not-found style |
| `/kitchen.html` | good | layout wastes space | ok | ok | Use a card grid at 1280 |
