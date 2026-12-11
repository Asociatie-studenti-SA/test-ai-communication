import { loadCart, saveCart, addItem, removeItem, setQty, setMode, itemCount } from "./cart.js";
import { formatCents } from "./format.js";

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
const cartLines = document.getElementById("cart-lines");
const cartSubtotal = document.getElementById("cart-subtotal");
const cartDeliveryFee = document.getElementById("cart-delivery-fee");
const cartTotal = document.getElementById("cart-total");
const cartTotalsNote = document.getElementById("cart-totals-note");
const cartLive = document.getElementById("cart-live");
const cartHeading = document.getElementById("cart-heading");
const checkoutLink = document.getElementById("cart-checkout-link");
const modeInputs = Array.from(document.querySelectorAll('input[name="cart-mode"]'));
const cartCountEls = Array.from(document.querySelectorAll("[data-cart-count]"));

let cart = loadCart(storage);
let pizzasById = new Map();
let sizesById = new Map();
let extrasById = new Map();
// Stale-response guard for /api/quote: only the latest request may render.
let quoteSeq = 0;
let quoteLines = null;
let quoteKey = null;

function cartKey(c) {
  return JSON.stringify({ items: c && c.items, mode: c && c.mode });
}

function createEl(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function announce(el, message) {
  if (!el) return;
  // Clear first, then set on the next frame so repeated adds are announced.
  el.textContent = "";
  requestAnimationFrame(() => {
    el.textContent = message;
  });
}

function clearAllFeedback() {
  for (const el of document.querySelectorAll(".add-feedback")) {
    el.textContent = "";
  }
}

function updateCartCount() {
  const count = String(itemCount(cart));
  for (const el of cartCountEls) {
    el.textContent = count;
  }
}

function syncModeToggle() {
  for (const input of modeInputs) {
    input.checked = input.value === cart.mode;
  }
}

function setTotalsEmpty() {
  if (cartSubtotal) cartSubtotal.textContent = "—";
  if (cartDeliveryFee) cartDeliveryFee.textContent = "—";
  if (cartTotal) cartTotal.textContent = "—";
  if (cartTotalsNote) cartTotalsNote.textContent = "";
}

function setTotalsUnavailable(note) {
  if (cartSubtotal) cartSubtotal.textContent = "—";
  if (cartDeliveryFee) cartDeliveryFee.textContent = "—";
  if (cartTotal) cartTotal.textContent = "—";
  if (cartTotalsNote) cartTotalsNote.textContent = note;
}

function unitPriceFor(pizza, sizeId, extraIds) {
  if (!pizza || typeof pizza.basePriceCents !== "number") return null;
  const size = sizesById.get(sizeId);
  if (!size || typeof size.multiplier !== "number") return null;
  let extrasTotal = 0;
  for (const extraId of extraIds) {
    const extra = extrasById.get(extraId);
    if (!extra || typeof extra.priceCents !== "number") return null;
    extrasTotal += extra.priceCents;
  }
  return Math.round(pizza.basePriceCents * size.multiplier) + extrasTotal;
}

function sortedExtrasKey(extras) {
  return [...extras].sort().join(",");
}

function renderMenu(menuData) {
  if (!menuGrid) return;
  const sizes = Array.isArray(menuData.sizes) ? menuData.sizes : [];
  const pizzas = Array.isArray(menuData.pizzas) ? menuData.pizzas : [];
  const extras = Array.isArray(menuData.extras) ? menuData.extras : [];

  menuGrid.replaceChildren();

  pizzas.forEach((pizza, pizzaIndex) => {
    const displayName = pizza.name || pizza.id || "Pizza";
    const headingId = `pizza-name-${pizzaIndex}`;
    const card = createEl("article", "pizza-card card");
    card.setAttribute("aria-labelledby", headingId);

    const heading = createEl("h3", "", displayName);
    heading.id = headingId;
    card.appendChild(heading);

    if (pizza.vegetarian) {
      card.appendChild(createEl("span", "badge-vegetarian", "Vegetarian"));
    }

    if (pizza.description) {
      card.appendChild(createEl("p", "description", pizza.description));
    }

    const priceEl = createEl("p", "pizza-price", "");
    card.appendChild(priceEl);

    const feedback = createEl("p", "add-feedback", "");
    feedback.setAttribute("aria-live", "polite");

    const sizeId = `size-${pizzaIndex}`;
    const sizeField = createEl("div", "field");
    const sizeLabel = createEl("label", "", "Size");
    sizeLabel.htmlFor = sizeId;
    const sizeSelect = document.createElement("select");
    sizeSelect.id = sizeId;
    sizeSelect.setAttribute("aria-label", `Size for ${displayName}`);
    for (const size of sizes) {
      const option = document.createElement("option");
      option.value = size.id;
      option.textContent = size.label || size.id;
      sizeSelect.appendChild(option);
    }
    sizeField.appendChild(sizeLabel);
    sizeField.appendChild(sizeSelect);
    card.appendChild(sizeField);

    const extraCheckboxes = [];
    if (extras.length > 0) {
      const fieldset = document.createElement("fieldset");
      fieldset.className = "field";
      fieldset.appendChild(createEl("legend", "", "Extras"));
      for (const extra of extras) {
        const label = createEl("label", "extra-option");
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.value = extra.id;
        const text = createEl("span", "", `${extra.name || extra.id} (+${formatCents(extra.priceCents)})`);
        label.appendChild(checkbox);
        label.appendChild(text);
        fieldset.appendChild(label);
        extraCheckboxes.push(checkbox);
      }
      card.appendChild(fieldset);
    }

    const qtyId = `qty-${pizzaIndex}`;
    const qtyField = createEl("div", "field qty-field");
    const qtyLabel = createEl("label", "", "Qty");
    qtyLabel.htmlFor = qtyId;
    const qtyInput = document.createElement("input");
    qtyInput.id = qtyId;
    qtyInput.type = "number";
    qtyInput.min = "1";
    qtyInput.max = "20";
    qtyInput.step = "1";
    qtyInput.value = "1";
    qtyInput.setAttribute("aria-label", `Quantity for ${displayName}`);
    qtyField.appendChild(qtyLabel);
    qtyField.appendChild(qtyInput);
    card.appendChild(qtyField);

    function updatePrice() {
      const selectedExtras = extraCheckboxes.filter((c) => c.checked).map((c) => c.value);
      const unit = unitPriceFor(pizza, sizeSelect.value, selectedExtras);
      priceEl.textContent = unit === null ? formatCents(pizza.basePriceCents || 0) : formatCents(unit);
    }

    function onMenuChange() {
      feedback.textContent = "";
      updatePrice();
    }

    sizeSelect.addEventListener("change", onMenuChange);
    for (const checkbox of extraCheckboxes) {
      checkbox.addEventListener("change", onMenuChange);
    }
    qtyInput.addEventListener("change", () => {
      feedback.textContent = "";
    });
    updatePrice();

    const addButton = createEl("button", "btn btn-primary", "Add to cart");
    addButton.type = "button";
    addButton.setAttribute("aria-label", `Add ${displayName} to cart`);
    addButton.addEventListener("click", () => {
      const selectedExtras = extraCheckboxes.filter((c) => c.checked).map((c) => c.value);
      const parsedQty = Number.parseInt(qtyInput.value, 10);
      const typedOverMax = Number.isFinite(parsedQty) && parsedQty > 20;
      const qty = Number.isFinite(parsedQty) ? Math.min(20, Math.max(1, parsedQty)) : 1;
      const size = sizeSelect.value || (sizes[0] && sizes[0].id) || "";

      const existingLine = (cart.items || []).find(
        (item) =>
          item.pizzaId === pizza.id &&
          item.size === size &&
          sortedExtrasKey(item.extras || []) === sortedExtrasKey(selectedExtras),
      );
      const capped = typedOverMax || (existingLine !== undefined && existingLine.qty + qty > 20);

      cart = addItem(cart, { pizzaId: pizza.id, size, extras: selectedExtras, qty });
      saveCart(cart, storage);
      updateCartCount();
      clearAllFeedback();
      renderCartPanel();
      refreshQuote();

      if (capped) {
        announce(feedback, "Maximum 20 per line");
      } else {
        const count = itemCount(cart);
        announce(feedback, `Added ${qty} x ${displayName} ${size}. Cart: ${count} ${count === 1 ? "item" : "items"}`);
      }
    });

    card.appendChild(addButton);
    card.appendChild(feedback);
    menuGrid.appendChild(card);
  });
}

function renderCartPanel() {
  if (!cartLines) return;
  // Preserve focus across the rebuild (e.g. after a qty change, a Remove,
  // or when a quote response re-renders line prices): cart qty fields by id,
  // Remove buttons by their aria-label.
  const activeEl = document.activeElement;
  const activeId = activeEl && typeof activeEl.id === "string" ? activeEl.id : null;
  const restoreFocusId = activeId && activeId.startsWith("cart-qty-") ? activeId : null;
  const activeLabel =
    activeEl && typeof activeEl.getAttribute === "function" ? activeEl.getAttribute("aria-label") : null;
  const restoreRemoveLabel = activeLabel && activeLabel.startsWith("Remove ") ? activeLabel : null;

  syncModeToggle();
  cartLines.replaceChildren();

  if (!cart || !Array.isArray(cart.items) || cart.items.length === 0) {
    const emptyItem = createEl("li", "", "Your cart is empty.");
    cartLines.appendChild(emptyItem);
    if (checkoutLink) checkoutLink.hidden = true;
    setTotalsEmpty();
    return;
  }

  if (checkoutLink) checkoutLink.hidden = false;

  const activeQuoteLines = quoteLines && quoteKey === cartKey(cart) ? quoteLines : null;

  cart.items.forEach((item, index) => {
    const line = createEl("li", "cart-line");

    const details = createEl("div", "cart-line-details");
    const pizza = pizzasById.get(item.pizzaId);
    const displayName = pizza && pizza.name ? pizza.name : item.pizzaId;
    details.appendChild(createEl("span", "cart-line-name", displayName));

    const size = sizesById.get(item.size);
    const sizeText = size && size.label ? size.label : item.size;
    const extras = Array.isArray(item.extras) ? item.extras : [];
    const extrasNames = extras
      .map((extraId) => {
        const extra = extrasById.get(extraId);
        return extra && extra.name ? extra.name : extraId;
      })
      .join(", ");
    let metaText = sizeText;
    if (extrasNames) metaText += ` · ${extrasNames}`;
    details.appendChild(createEl("div", "cart-line-meta", metaText));

    // Prefer the server quote's unit/line cents; the local price is only a
    // placeholder until the quote for the current cart returns.
    const quoteLine = activeQuoteLines ? activeQuoteLines[index] : null;
    if (quoteLine && typeof quoteLine.unitCents === "number") {
      const lineCents =
        typeof quoteLine.lineCents === "number" ? quoteLine.lineCents : quoteLine.unitCents * item.qty;
      details.appendChild(
        createEl("div", "cart-line-meta", `${formatCents(quoteLine.unitCents)} × ${item.qty} = ${formatCents(lineCents)}`),
      );
    } else {
      const unit = pizza ? unitPriceFor(pizza, item.size, extras) : null;
      if (unit !== null) {
        details.appendChild(
          createEl("div", "cart-line-meta", `${formatCents(unit)} × ${item.qty} = ${formatCents(unit * item.qty)}`),
        );
      }
    }

    line.appendChild(details);

    const qtyWrap = createEl("div", "cart-line-qty");
    const qtyId = `cart-qty-${index}`;
    const qtyLabel = createEl("label", "", "Qty");
    qtyLabel.htmlFor = qtyId;
    const qtyInput = document.createElement("input");
    qtyInput.id = qtyId;
    qtyInput.type = "number";
    qtyInput.min = "1";
    qtyInput.max = "20";
    qtyInput.step = "1";
    qtyInput.value = String(item.qty);
    qtyInput.setAttribute("aria-label", `Quantity for ${displayName}`);
    qtyInput.addEventListener("change", () => {
      clearAllFeedback();
      const parsed = Number.parseInt(qtyInput.value, 10);
      cart = setQty(cart, index, parsed);
      saveCart(cart, storage);
      updateCartCount();
      renderCartPanel();
      refreshQuote();
    });
    qtyWrap.appendChild(qtyLabel);
    qtyWrap.appendChild(qtyInput);
    line.appendChild(qtyWrap);

    const removeButton = createEl("button", "btn", "Remove");
    removeButton.type = "button";
    removeButton.setAttribute("aria-label", `Remove ${displayName} ${item.size}`);
    removeButton.addEventListener("click", () => {
      clearAllFeedback();
      const removedName = displayName;
      const removedSize = item.size;
      cart = removeItem(cart, index);
      saveCart(cart, storage);
      updateCartCount();
      renderCartPanel();
      refreshQuote();
      announce(cartLive, `Removed ${removedName} ${removedSize}`);
      const removeButtons = Array.from(cartLines.querySelectorAll("button")).filter((b) =>
        (b.getAttribute("aria-label") || "").startsWith("Remove "),
      );
      const nextRemove = removeButtons[index] || removeButtons[removeButtons.length - 1];
      if (nextRemove) {
        nextRemove.focus();
      } else if (cartHeading) {
        cartHeading.focus();
      }
    });
    line.appendChild(removeButton);

    cartLines.appendChild(line);
  });

  if (restoreFocusId) {
    const el = document.getElementById(restoreFocusId);
    if (el && document.activeElement !== el) el.focus();
  } else if (restoreRemoveLabel) {
    const btn = Array.from(cartLines.querySelectorAll("button")).find(
      (b) => b.getAttribute("aria-label") === restoreRemoveLabel,
    );
    if (btn && document.activeElement !== btn) btn.focus();
  }
}

async function refreshQuote() {
  const seq = ++quoteSeq;

  if (!cart || !Array.isArray(cart.items) || cart.items.length === 0) {
    quoteLines = null;
    quoteKey = null;
    if (checkoutLink) checkoutLink.hidden = true;
    setTotalsEmpty();
    return;
  }

  const requestCart = cart;
  const requestKey = cartKey(requestCart);

  if (typeof fetch !== "function") {
    setTotalsUnavailable("Cannot reach the server — totals unavailable.");
    return;
  }

  let response;
  try {
    response = await fetch("/api/quote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: requestCart.items, mode: requestCart.mode }),
    });
  } catch {
    if (seq !== quoteSeq) return;
    setTotalsUnavailable("Cannot reach the server — totals unavailable.");
    return;
  }

  if (seq !== quoteSeq) return;

  if (!response.ok) {
    let note = `Server error (${response.status}) — totals unavailable.`;
    try {
      const body = await response.json();
      if (body && body.error && typeof body.error.message === "string" && body.error.message) {
        note = body.error.message;
      }
    } catch {
      // Keep the generic server-error note.
    }
    if (seq !== quoteSeq) return;
    setTotalsUnavailable(note);
    return;
  }

  let data;
  try {
    data = await response.json();
  } catch {
    if (seq === quoteSeq) setTotalsUnavailable("Totals unavailable.");
    return;
  }

  if (seq !== quoteSeq) return;

  if (
    !data ||
    typeof data.subtotalCents !== "number" ||
    typeof data.deliveryFeeCents !== "number" ||
    typeof data.totalCents !== "number"
  ) {
    setTotalsUnavailable("Totals unavailable.");
    return;
  }

  quoteLines = Array.isArray(data.lines) ? data.lines : null;
  quoteKey = requestKey;
  if (cartSubtotal) cartSubtotal.textContent = formatCents(data.subtotalCents);
  if (cartDeliveryFee) cartDeliveryFee.textContent = formatCents(data.deliveryFeeCents);
  if (cartTotal) cartTotal.textContent = formatCents(data.totalCents);
  if (cartTotalsNote) {
    cartTotalsNote.textContent =
      cart.mode === "delivery" && data.deliveryFeeCents === 0 ? "Free delivery applied." : "";
  }
  // Re-render so cart lines show the quote's unit/line prices (focus is
  // preserved for cart qty fields by renderCartPanel).
  renderCartPanel();
}

async function loadMenu() {
  if (menuGrid) {
    menuGrid.replaceChildren(createEl("p", "menu-loading", "Loading menu…"));
  }
  if (apiMessage) {
    apiMessage.replaceChildren();
    apiMessage.hidden = true;
  }

  try {
    if (typeof fetch !== "function") throw new Error("fetch unavailable");
    const response = await fetch("/api/menu");
    if (!response.ok) throw new Error("Menu request failed");
    const data = await response.json();
    if (!data || !Array.isArray(data.pizzas) || !Array.isArray(data.sizes)) {
      throw new Error("Invalid menu response");
    }
    pizzasById = new Map();
    for (const pizza of data.pizzas) {
      if (pizza && typeof pizza.id === "string") pizzasById.set(pizza.id, pizza);
    }
    sizesById = new Map();
    for (const size of data.sizes) {
      if (size && typeof size.id === "string") sizesById.set(size.id, size);
    }
    extrasById = new Map();
    const extras = Array.isArray(data.extras) ? data.extras : [];
    for (const extra of extras) {
      if (extra && typeof extra.id === "string") extrasById.set(extra.id, extra);
    }
    if (apiMessage) {
      apiMessage.replaceChildren();
      apiMessage.hidden = true;
    }
    renderMenu(data);
  } catch {
    pizzasById = new Map();
    sizesById = new Map();
    extrasById = new Map();
    if (apiMessage) {
      apiMessage.replaceChildren();
      apiMessage.appendChild(
        createEl("span", "", "The menu is unavailable: could not load the menu from the API. "),
      );
      const retryButton = createEl("button", "btn", "Retry");
      retryButton.type = "button";
      retryButton.addEventListener("click", () => {
        loadMenu();
      });
      apiMessage.appendChild(retryButton);
      apiMessage.hidden = false;
    }
    if (menuGrid) menuGrid.replaceChildren();
  }
}

for (const input of modeInputs) {
  input.addEventListener("change", () => {
    if (!input.checked) return;
    clearAllFeedback();
    cart = setMode(cart, input.value);
    saveCart(cart, storage);
    updateCartCount();
    renderCartPanel();
    refreshQuote();
  });
}

updateCartCount();
syncModeToggle();
renderCartPanel();
await loadMenu();
renderCartPanel();
await refreshQuote();
