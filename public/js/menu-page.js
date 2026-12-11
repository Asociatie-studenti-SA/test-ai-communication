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
const checkoutLink = document.getElementById("cart-checkout-link");
const modeInputs = Array.from(document.querySelectorAll('input[name="cart-mode"]'));
const cartCountEls = Array.from(document.querySelectorAll("[data-cart-count]"));

let cart = loadCart(storage);
let menu = null;
let pizzasById = new Map();
let sizesById = new Map();
let extrasById = new Map();

function createEl(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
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

function setTotalsUnavailable() {
  if (cartSubtotal) cartSubtotal.textContent = "—";
  if (cartDeliveryFee) cartDeliveryFee.textContent = "—";
  if (cartTotal) cartTotal.textContent = "—";
  if (cartTotalsNote) cartTotalsNote.textContent = "Totals unavailable";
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

function renderMenu(menuData) {
  if (!menuGrid) return;
  const sizes = Array.isArray(menuData.sizes) ? menuData.sizes : [];
  const pizzas = Array.isArray(menuData.pizzas) ? menuData.pizzas : [];
  const extras = Array.isArray(menuData.extras) ? menuData.extras : [];

  menuGrid.replaceChildren();

  pizzas.forEach((pizza, pizzaIndex) => {
    const card = createEl("article", "pizza-card card");

    card.appendChild(createEl("h3", "", pizza.name || pizza.id || ""));

    if (pizza.vegetarian) {
      card.appendChild(createEl("span", "badge-vegetarian", "Vegetarian"));
    }

    if (pizza.description) {
      card.appendChild(createEl("p", "description", pizza.description));
    }

    const priceEl = createEl("p", "pizza-price", "");
    card.appendChild(priceEl);

    const sizeId = `size-${pizzaIndex}`;
    const sizeLabel = createEl("label", "", "Size");
    sizeLabel.htmlFor = sizeId;
    const sizeSelect = document.createElement("select");
    sizeSelect.id = sizeId;
    for (const size of sizes) {
      const option = document.createElement("option");
      option.value = size.id;
      option.textContent = size.label || size.id;
      sizeSelect.appendChild(option);
    }
    card.appendChild(sizeLabel);
    card.appendChild(sizeSelect);

    const extraCheckboxes = [];
    if (extras.length > 0) {
      const fieldset = document.createElement("fieldset");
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
    const qtyLabel = createEl("label", "qty-field", "Qty");
    qtyLabel.htmlFor = qtyId;
    const qtyInput = document.createElement("input");
    qtyInput.id = qtyId;
    qtyInput.type = "number";
    qtyInput.min = "1";
    qtyInput.max = "20";
    qtyInput.step = "1";
    qtyInput.value = "1";
    card.appendChild(qtyLabel);
    card.appendChild(qtyInput);

    function updatePrice() {
      const selectedExtras = extraCheckboxes.filter((c) => c.checked).map((c) => c.value);
      const unit = unitPriceFor(pizza, sizeSelect.value, selectedExtras);
      priceEl.textContent = unit === null ? formatCents(pizza.basePriceCents || 0) : formatCents(unit);
    }

    sizeSelect.addEventListener("change", updatePrice);
    for (const checkbox of extraCheckboxes) {
      checkbox.addEventListener("change", updatePrice);
    }
    updatePrice();

    const feedback = createEl("p", "add-feedback", "");
    feedback.setAttribute("aria-live", "polite");

    const addButton = createEl("button", "btn btn-primary", "Add to cart");
    addButton.type = "button";
    addButton.addEventListener("click", () => {
      const selectedExtras = extraCheckboxes.filter((c) => c.checked).map((c) => c.value);
      const parsedQty = Number.parseInt(qtyInput.value, 10);
      const qty = Number.isFinite(parsedQty) ? Math.min(20, Math.max(1, parsedQty)) : 1;
      const size = sizeSelect.value || (sizes[0] && sizes[0].id) || "";
      cart = addItem(cart, { pizzaId: pizza.id, size, extras: selectedExtras, qty });
      saveCart(cart, storage);
      updateCartCount();
      renderCartPanel();
      refreshQuote();
      feedback.textContent = "Added to cart";
    });

    card.appendChild(addButton);
    card.appendChild(feedback);
    menuGrid.appendChild(card);
  });
}

function renderCartPanel() {
  if (!cartLines) return;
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

    const unit = pizza ? unitPriceFor(pizza, item.size, extras) : null;
    if (unit !== null) {
      details.appendChild(
        createEl("div", "cart-line-meta", `${formatCents(unit)} × ${item.qty} = ${formatCents(unit * item.qty)}`),
      );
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
    qtyInput.addEventListener("change", () => {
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
    removeButton.addEventListener("click", () => {
      cart = removeItem(cart, index);
      saveCart(cart, storage);
      updateCartCount();
      renderCartPanel();
      refreshQuote();
    });
    line.appendChild(removeButton);

    cartLines.appendChild(line);
  });
}

async function refreshQuote() {
  if (!cart || !Array.isArray(cart.items) || cart.items.length === 0) {
    if (checkoutLink) checkoutLink.hidden = true;
    setTotalsEmpty();
    return;
  }

  try {
    if (typeof fetch !== "function") throw new Error("fetch unavailable");
    const response = await fetch("/api/quote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: cart.items, mode: cart.mode }),
    });
    if (!response.ok) throw new Error("Quote request failed");
    const data = await response.json();
    if (
      !data ||
      typeof data.subtotalCents !== "number" ||
      typeof data.deliveryFeeCents !== "number" ||
      typeof data.totalCents !== "number"
    ) {
      throw new Error("Invalid quote response");
    }
    if (cartSubtotal) cartSubtotal.textContent = formatCents(data.subtotalCents);
    if (cartDeliveryFee) cartDeliveryFee.textContent = formatCents(data.deliveryFeeCents);
    if (cartTotal) cartTotal.textContent = formatCents(data.totalCents);
    if (cartTotalsNote) {
      cartTotalsNote.textContent =
        cart.mode === "delivery" && data.deliveryFeeCents === 0 ? "Free delivery applied." : "";
    }
  } catch {
    setTotalsUnavailable();
  }
}

async function loadMenu() {
  try {
    if (typeof fetch !== "function") throw new Error("fetch unavailable");
    const response = await fetch("/api/menu");
    if (!response.ok) throw new Error("Menu request failed");
    const data = await response.json();
    if (!data || !Array.isArray(data.pizzas) || !Array.isArray(data.sizes)) {
      throw new Error("Invalid menu response");
    }
    menu = data;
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
      apiMessage.textContent = "";
      apiMessage.hidden = true;
    }
    renderMenu(data);
  } catch {
    menu = null;
    pizzasById = new Map();
    sizesById = new Map();
    extrasById = new Map();
    if (apiMessage) {
      apiMessage.textContent =
        "The menu is unavailable: could not load the menu from the API. Please try again later.";
      apiMessage.hidden = false;
    }
    if (menuGrid) menuGrid.replaceChildren();
  }
}

for (const input of modeInputs) {
  input.addEventListener("change", () => {
    if (!input.checked) return;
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
