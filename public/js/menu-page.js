import { loadCart, saveCart, addItem, removeItem, setQty, setMode, itemCount } from "./cart.js";
import { formatCents } from "./format.js";
import {
  MAX_LINE_QTY,
  MENU_ERROR_TEXT,
  QTY_HINT_TEXT,
  UPDATING_TOTALS_TEXT,
  addFeedbackText,
  cartKey,
  createRequestSequence,
  describeLine,
  emptyMenuIndex,
  indexMenu,
  isValidMenu,
  isValidQuote,
  lineLabels,
  linePriceFor,
  parseQty,
  quoteErrorText,
  quotedLines,
  totalsNoteText,
  unitPriceCents,
} from "./menu-logic.js";

const PLACEHOLDER = "—";

function getStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const storage = getStorage();

const menuGrid = document.getElementById("menu-grid");
const apiMessage = document.getElementById("api-message");
const apiMessageText = document.getElementById("api-message-text");
const retryButton = document.getElementById("menu-retry");
const cartHeading = document.getElementById("cart-heading");
const cartLive = document.getElementById("cart-live");
const cartLines = document.getElementById("cart-lines");
const cartTotals = document.getElementById("cart-totals");
const cartSubtotal = document.getElementById("cart-subtotal");
const cartDeliveryFee = document.getElementById("cart-delivery-fee");
const cartTotal = document.getElementById("cart-total");
const cartTotalsNote = document.getElementById("cart-totals-note");
const checkoutLink = document.getElementById("cart-checkout-link");
const modeInputs = Array.from(document.querySelectorAll('input[name="cart-mode"]'));
const countTargets = Array.from(document.querySelectorAll("[data-cart-count], [data-view-cart-count]"));

let cart = loadCart(storage);
let menuIndex = emptyMenuIndex();
// The last successful quote and the cart it was computed for.
let lastQuote = null;
const quoteRequests = createRequestSequence();

function createEl(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Clear, then set on the next frame, so a repeated message is announced again.
function announce(target, message) {
  target.textContent = "";
  requestAnimationFrame(() => {
    target.textContent = message;
  });
}

function createViewCartLink() {
  const link = createEl("a", "feedback-cart-link", `View cart (${itemCount(cart)})`);
  link.href = "#cart-heading";
  return link;
}

function showAddFeedback(feedback, message, { withCartLink }) {
  feedback.replaceChildren();
  requestAnimationFrame(() => {
    feedback.replaceChildren(createEl("span", "", `${message} `));
    if (withCartLink) feedback.appendChild(createViewCartLink());
  });
}

function clearAllFeedback() {
  for (const feedback of document.querySelectorAll(".add-feedback")) {
    feedback.replaceChildren();
  }
}

function updateCartCount() {
  const count = String(itemCount(cart));
  for (const target of countTargets) {
    target.textContent = count;
  }
}

function syncModeToggle() {
  for (const input of modeInputs) {
    input.checked = input.value === cart.mode;
  }
}

// ---- totals ----

function setTotals(quote) {
  cartSubtotal.textContent = quote ? formatCents(quote.subtotalCents) : PLACEHOLDER;
  cartDeliveryFee.textContent = quote ? formatCents(quote.deliveryFeeCents) : PLACEHOLDER;
  cartTotal.textContent = quote ? formatCents(quote.totalCents) : PLACEHOLDER;
}

function setTotalsNote(text, { isError }) {
  cartTotalsNote.textContent = text;
  cartTotalsNote.classList.toggle("status-error", isError);
}

function setTotalsBusy(busy) {
  cartTotals.setAttribute("aria-busy", String(busy));
}

async function readJson(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function requestQuote(requestCart) {
  let response;
  try {
    response = await fetch("/api/quote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: requestCart.items, mode: requestCart.mode }),
    });
  } catch {
    return { error: quoteErrorText(null, null) };
  }
  const body = await readJson(response);
  if (!response.ok || !isValidQuote(body)) {
    return { error: quoteErrorText(response.status, body) };
  }
  return { quote: body };
}

// Quote responses never rebuild the cart list: they update totals and the
// line price texts in place, so a qty being typed is never touched.
async function refreshQuote() {
  const requestId = quoteRequests.next();
  if (cart.items.length === 0) {
    lastQuote = null;
    setTotalsBusy(false);
    setTotals(null);
    setTotalsNote("", { isError: false });
    return;
  }

  const requestCart = cart;
  setTotalsBusy(true);
  setTotalsNote(UPDATING_TOTALS_TEXT, { isError: false });
  const result = await requestQuote(requestCart);
  if (!quoteRequests.isCurrent(requestId)) return;

  setTotalsBusy(false);
  if (result.error) {
    lastQuote = null;
    setTotals(null);
    setTotalsNote(result.error, { isError: true });
  } else {
    lastQuote = { key: cartKey(requestCart), quote: result.quote };
    setTotals(result.quote);
    setTotalsNote(totalsNoteText(requestCart.mode, result.quote), { isError: false });
  }
  fillLinePrices();
}

// ---- cart panel ----

// Server prices when the latest quote matches the cart, else a local estimate.
function fillLinePrices() {
  const lines = quotedLines(lastQuote, cart);
  cart.items.forEach((item, index) => {
    const target = document.getElementById(`cart-line-price-${index}`);
    if (target) target.textContent = linePriceFor(menuIndex, item, lines[index]);
  });
}

function commitCart(nextCart) {
  cart = saveCart(nextCart, storage);
  updateCartCount();
}

function focusAfterRemove(index) {
  const next = document.getElementById(`cart-remove-${index}`) || document.getElementById(`cart-remove-${index - 1}`);
  (next || cartHeading).focus();
}

function onRemove(index, labels) {
  clearAllFeedback();
  commitCart(removeItem(cart, index));
  renderCartPanel();
  refreshQuote();
  announce(cartLive, labels.removed);
  focusAfterRemove(index);
}

// A qty commit that keeps the line updates it in place (focus stays put).
function onQtyCommit(index, input, labels) {
  clearAllFeedback();
  const currentQty = cart.items[index].qty;
  const requested = parseQty(input.value);
  if (requested === null) {
    input.value = String(currentQty);
    announce(cartLive, QTY_HINT_TEXT);
    return;
  }
  commitCart(setQty(cart, index, requested));
  const savedQty = cart.items[index].qty;
  input.value = String(savedQty);
  if (savedQty < requested) announce(cartLive, labels.capped);
  if (savedQty === currentQty) return;
  fillLinePrices();
  refreshQuote();
}

function renderQtyControl(item, index, labels) {
  const wrap = createEl("div", "cart-line-qty");
  const input = createEl("input", "input");
  input.id = `cart-qty-${index}`;
  input.type = "number";
  input.inputMode = "numeric";
  input.min = "1";
  input.max = String(MAX_LINE_QTY);
  input.step = "1";
  input.value = String(item.qty);
  input.setAttribute("aria-label", labels.qty);
  input.addEventListener("change", () => onQtyCommit(index, input, labels));
  const label = createEl("label", "", "Qty");
  label.htmlFor = input.id;
  wrap.append(label, input);
  return wrap;
}

function renderCartLine(item, index) {
  const description = describeLine(menuIndex, item);
  const labels = lineLabels(description);
  const line = createEl("li", "cart-line");

  const details = createEl("div", "cart-line-details");
  const price = createEl("div", "cart-line-meta");
  price.id = `cart-line-price-${index}`;
  details.append(createEl("span", "cart-line-name", description), price);

  const removeButton = createEl("button", "btn", "Remove");
  removeButton.type = "button";
  removeButton.id = `cart-remove-${index}`;
  removeButton.setAttribute("aria-label", labels.remove);
  removeButton.addEventListener("click", () => onRemove(index, labels));

  line.append(details, renderQtyControl(item, index, labels), removeButton);
  return line;
}

// Rebuilds the list; only called when the cart lines change (add, remove,
// menu (re)load). Focus inside the list is restored by line index.
function renderCartPanel() {
  const focusedId = cartLines.contains(document.activeElement) ? document.activeElement.id : "";
  syncModeToggle();

  if (cart.items.length === 0) {
    cartLines.replaceChildren(createEl("li", "cart-empty", "Your cart is empty."));
    checkoutLink.hidden = true;
    return;
  }

  checkoutLink.hidden = false;
  cartLines.replaceChildren(...cart.items.map(renderCartLine));
  fillLinePrices();
  if (focusedId) {
    (document.getElementById(focusedId) || cartHeading).focus();
  }
}

// ---- menu ----

function selectedExtras(checkboxes) {
  return checkboxes.filter((checkbox) => checkbox.checked).map((checkbox) => checkbox.value);
}

function renderSizeField(sizes, index, displayName) {
  const field = createEl("div", "field");
  const select = document.createElement("select");
  select.id = `size-${index}`;
  select.setAttribute("aria-label", `Size for ${displayName}`);
  for (const size of sizes) {
    const option = createEl("option", "", size.label || size.id);
    option.value = size.id;
    select.appendChild(option);
  }
  const label = createEl("label", "", "Size");
  label.htmlFor = select.id;
  field.append(label, select);
  return { field, select };
}

function renderExtrasField(extras) {
  const fieldset = createEl("fieldset", "extras-field");
  fieldset.appendChild(createEl("legend", "", "Extras"));
  const checkboxes = extras.map((extra) => {
    const label = createEl("label", "extra-option");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.value = extra.id;
    label.append(checkbox, createEl("span", "", `${extra.name || extra.id} (+${formatCents(extra.priceCents)})`));
    fieldset.appendChild(label);
    return checkbox;
  });
  return { fieldset, checkboxes };
}

function renderQtyField(index, displayName) {
  const field = createEl("div", "field qty-field");
  const input = document.createElement("input");
  input.id = `qty-${index}`;
  input.type = "number";
  input.inputMode = "numeric";
  input.min = "1";
  input.max = String(MAX_LINE_QTY);
  input.step = "1";
  input.value = "1";
  input.setAttribute("aria-label", `Qty for ${displayName}`);
  const label = createEl("label", "", "Qty");
  label.htmlFor = input.id;
  field.append(label, input);
  return { field, input };
}

function onAdd({ pizza, sizeSelect, checkboxes, qtyInput, feedback }) {
  const requested = parseQty(qtyInput.value);
  if (requested === null) {
    showAddFeedback(feedback, QTY_HINT_TEXT, { withCartLink: false });
    return;
  }
  const item = { pizzaId: pizza.id, size: sizeSelect.value, extras: selectedExtras(checkboxes), qty: requested };
  // Only the merged (or new) line changes, so the count difference is that
  // line's qty after addItem minus its qty before: cart.js decides the cap.
  const countBefore = itemCount(cart);
  commitCart(addItem(cart, item));
  const added = itemCount(cart) - countBefore;
  if (added > 0) {
    renderCartPanel();
    refreshQuote();
  }

  clearAllFeedback();
  const message = addFeedbackText({
    description: describeLine(menuIndex, item),
    requested,
    added,
    cartCount: itemCount(cart),
  });
  showAddFeedback(feedback, message, { withCartLink: true });
}

function renderPizzaCard(pizza, index, sizes, extras) {
  const displayName = pizza.name || pizza.id;
  const card = createEl("article", "pizza-card card");
  const heading = createEl("h3", "", displayName);
  heading.id = `pizza-name-${index}`;
  card.setAttribute("aria-labelledby", heading.id);
  card.appendChild(heading);
  if (pizza.vegetarian) card.appendChild(createEl("span", "badge-vegetarian", "Vegetarian"));
  if (pizza.description) card.appendChild(createEl("p", "description", pizza.description));

  const price = createEl("p", "pizza-price");
  const feedback = createEl("p", "add-feedback");
  feedback.setAttribute("aria-live", "polite");
  const { field: sizeField, select: sizeSelect } = renderSizeField(sizes, index, displayName);
  const { fieldset, checkboxes } = renderExtrasField(extras);
  const { field: qtyField, input: qtyInput } = renderQtyField(index, displayName);

  function updatePrice() {
    const unit = unitPriceCents(menuIndex, { pizzaId: pizza.id, size: sizeSelect.value, extras: selectedExtras(checkboxes) });
    price.textContent = unit === null ? "" : formatCents(unit);
  }
  function onOptionsChange() {
    feedback.replaceChildren();
    updatePrice();
  }
  sizeSelect.addEventListener("change", onOptionsChange);
  for (const checkbox of checkboxes) checkbox.addEventListener("change", onOptionsChange);
  qtyInput.addEventListener("change", () => feedback.replaceChildren());
  updatePrice();

  const addButton = createEl("button", "btn btn-primary", "Add to cart");
  addButton.type = "button";
  addButton.setAttribute("aria-label", `Add to cart: ${displayName}`);
  addButton.addEventListener("click", () => onAdd({ pizza, sizeSelect, checkboxes, qtyInput, feedback }));

  card.append(price, sizeField);
  if (extras.length > 0) card.appendChild(fieldset);
  card.append(qtyField, addButton, feedback);
  return card;
}

function renderMenu(menu) {
  const extras = Array.isArray(menu.extras) ? menu.extras : [];
  const cards = menu.pizzas
    .filter((pizza) => pizza && typeof pizza.id === "string")
    .map((pizza, index) => renderPizzaCard(pizza, index, menu.sizes, extras));
  menuGrid.replaceChildren(...cards);
}

async function fetchMenu() {
  const response = await fetch("/api/menu");
  if (!response.ok) throw new Error(`GET /api/menu failed with ${response.status}`);
  const menu = await response.json();
  if (!isValidMenu(menu)) throw new Error("GET /api/menu returned an invalid menu");
  return menu;
}

// Returns true when the menu loaded and rendered.
async function loadMenu() {
  menuGrid.replaceChildren(createEl("p", "menu-loading", "Loading menu…"));
  try {
    const menu = await fetchMenu();
    menuIndex = indexMenu(menu);
    renderMenu(menu);
    apiMessage.hidden = true;
    return true;
  } catch {
    menuGrid.replaceChildren();
    apiMessage.hidden = false;
    announce(apiMessageText, MENU_ERROR_TEXT);
    return false;
  }
}

// The Retry button stays in the DOM and focusable while loading
// (aria-disabled instead of disabled). On success focus moves to the menu.
async function onRetry() {
  if (retryButton.getAttribute("aria-disabled") === "true") return;
  retryButton.setAttribute("aria-disabled", "true");
  retryButton.textContent = "Retrying…";
  const loaded = await loadMenu();
  retryButton.removeAttribute("aria-disabled");
  retryButton.textContent = "Retry";
  if (!loaded) return;
  renderCartPanel();
  refreshQuote();
  menuGrid.focus();
}

retryButton.addEventListener("click", onRetry);

for (const input of modeInputs) {
  input.addEventListener("change", () => {
    if (!input.checked) return;
    clearAllFeedback();
    commitCart(setMode(cart, input.value));
    refreshQuote();
  });
}

updateCartCount();
renderCartPanel();
refreshQuote();
if (await loadMenu()) renderCartPanel();
