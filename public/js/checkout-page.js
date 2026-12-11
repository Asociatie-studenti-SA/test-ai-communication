import { validateCustomer, buildOrderPayload } from "./checkout-logic.js";

const emptyCartEl = document.getElementById("empty-cart");
const checkoutBlockEl = document.getElementById("checkout-block");
const formEl = document.getElementById("checkout-form");
const summaryLinesEl = document.getElementById("summary-lines");
const summaryModeEl = document.getElementById("summary-mode");
const summarySubtotalEl = document.getElementById("summary-subtotal");
const summaryDeliveryFeeEl = document.getElementById("summary-delivery-fee");
const summaryTotalEl = document.getElementById("summary-total");
const summaryUnavailableEl = document.getElementById("summary-unavailable");
const addressFieldEl = document.getElementById("address-field");
const addressRequiredHintEl = document.getElementById("address-required-hint");
const nameInputEl = document.getElementById("name");
const phoneInputEl = document.getElementById("phone");
const addressInputEl = document.getElementById("address");
const generalErrorEl = document.getElementById("general-error");
const submitButtonEl = document.getElementById("place-order-btn");

let menu = null;

function formatCents(cents) {
  const value = typeof cents === "number" && Number.isFinite(cents) ? Math.trunc(cents) : 0;
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  const euros = Math.floor(abs / 100);
  const remainder = String(abs % 100).padStart(2, "0");
  return `${sign}${euros}.${remainder} €`;
}

function updateCartCount(cart) {
  let count = 0;
  if (cart && Array.isArray(cart.items)) {
    for (const item of cart.items) {
      if (item && typeof item.qty === "number" && Number.isFinite(item.qty)) {
        count += item.qty;
      }
    }
  }
  for (const el of document.querySelectorAll("[data-cart-count]")) {
    el.textContent = String(count);
  }
}

function readCart() {
  try {
    const raw = localStorage.getItem("pizzaswarm.cart.v1");
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.items) || parsed.items.length === 0) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function setFieldError(field, message) {
  const errorEl = document.getElementById(`${field}-error`);
  const targets =
    field === "payment"
      ? Array.from(document.querySelectorAll('input[name="payment"]'))
      : [document.getElementById(field)].filter(Boolean);
  if (!errorEl) {
    return;
  }
  if (message) {
    errorEl.textContent = message;
    errorEl.hidden = false;
    for (const el of targets) {
      el.setAttribute("aria-invalid", "true");
      el.setAttribute("aria-describedby", `${field}-error`);
    }
  } else {
    errorEl.textContent = "";
    errorEl.hidden = true;
    for (const el of targets) {
      el.removeAttribute("aria-invalid");
      el.removeAttribute("aria-describedby");
    }
  }
}

function clearFieldErrors() {
  for (const field of ["name", "phone", "address", "payment"]) {
    setFieldError(field, "");
  }
}

function setGeneralError(message) {
  if (!generalErrorEl) {
    return;
  }
  if (message) {
    generalErrorEl.textContent = message;
    generalErrorEl.hidden = false;
  } else {
    generalErrorEl.textContent = "";
    generalErrorEl.hidden = true;
  }
}

function focusField(field) {
  let target = null;
  if (field === "name") {
    target = nameInputEl;
  } else if (field === "phone") {
    target = phoneInputEl;
  } else if (field === "address") {
    target = addressInputEl;
  } else if (field === "payment") {
    target =
      document.querySelector('input[name="payment"][value="cash"]') ||
      document.querySelector('input[name="payment"]');
  }
  if (target && typeof target.focus === "function") {
    target.focus();
  }
}

function getPizzaName(pizzaId) {
  if (!menu || !Array.isArray(menu.pizzas)) {
    return pizzaId;
  }
  const pizza = menu.pizzas.find((p) => p && p.id === pizzaId);
  return pizza && pizza.name ? pizza.name : pizzaId;
}

function getSizeLabel(sizeId) {
  if (!menu || !Array.isArray(menu.sizes)) {
    return sizeId;
  }
  const size = menu.sizes.find((s) => s && s.id === sizeId);
  return size && size.label ? size.label : sizeId;
}

function getExtraName(extraId) {
  if (!menu || !Array.isArray(menu.extras)) {
    return extraId;
  }
  const extra = menu.extras.find((e) => e && e.id === extraId);
  return extra && extra.name ? extra.name : extraId;
}

function describeItem(item, priceText) {
  const name = typeof item.name === "string" && item.name ? item.name : getPizzaName(item.pizzaId);
  const size = item.size ? ` (${getSizeLabel(item.size)})` : "";
  const extras =
    Array.isArray(item.extras) && item.extras.length > 0
      ? ` + ${item.extras.map((id) => getExtraName(id)).join(", ")}`
      : "";
  const qty = typeof item.qty === "number" ? item.qty : 1;
  const suffix = priceText ? ` — ${priceText}` : "";
  return `${name}${size}${extras} × ${qty}${suffix}`;
}

function renderFallbackLines(items) {
  if (!summaryLinesEl) {
    return;
  }
  summaryLinesEl.textContent = "";
  for (const item of items) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const li = document.createElement("li");
    li.textContent = describeItem(item, "");
    summaryLinesEl.appendChild(li);
  }
}

function renderQuote(quote) {
  if (summaryLinesEl) {
    summaryLinesEl.textContent = "";
    const lines = quote && Array.isArray(quote.lines) ? quote.lines : [];
    for (const line of lines) {
      if (!line || typeof line !== "object") {
        continue;
      }
      const li = document.createElement("li");
      const price =
        typeof line.lineCents === "number" ? formatCents(line.lineCents) : "";
      li.textContent = describeItem(line, price);
      summaryLinesEl.appendChild(li);
    }
  }
  if (summarySubtotalEl) {
    summarySubtotalEl.textContent =
      quote && typeof quote.subtotalCents === "number" ? formatCents(quote.subtotalCents) : "—";
  }
  if (summaryDeliveryFeeEl) {
    summaryDeliveryFeeEl.textContent =
      quote && typeof quote.deliveryFeeCents === "number"
        ? formatCents(quote.deliveryFeeCents)
        : "—";
  }
  if (summaryTotalEl) {
    summaryTotalEl.textContent =
      quote && typeof quote.totalCents === "number" ? formatCents(quote.totalCents) : "—";
  }
  if (summaryUnavailableEl) {
    summaryUnavailableEl.textContent = "Totals unavailable";
    summaryUnavailableEl.hidden = true;
  }
}

function showTotalsUnavailable() {
  if (summaryUnavailableEl) {
    summaryUnavailableEl.textContent = "Totals unavailable";
    summaryUnavailableEl.hidden = false;
  }
  if (summarySubtotalEl) {
    summarySubtotalEl.textContent = "—";
  }
  if (summaryDeliveryFeeEl) {
    summaryDeliveryFeeEl.textContent = "—";
  }
  if (summaryTotalEl) {
    summaryTotalEl.textContent = "—";
  }
}

async function loadMenu() {
  try {
    const response = await fetch("/api/menu");
    if (!response.ok) {
      return;
    }
    menu = await response.json();
  } catch {
    // Menu unavailable; item descriptions will show ids instead of names.
  }
}

async function fetchQuote(cart, mode) {
  try {
    const response = await fetch("/api/quote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: cart.items, mode }),
    });
    if (!response.ok) {
      return { ok: false, quote: null };
    }
    return { ok: true, quote: await response.json() };
  } catch {
    return { ok: false, quote: null };
  }
}

async function initSummary(cart, mode) {
  const [, quoteResult] = await Promise.all([loadMenu(), fetchQuote(cart, mode)]);
  if (quoteResult.ok) {
    renderQuote(quoteResult.quote);
  } else {
    renderFallbackLines(cart.items);
    showTotalsUnavailable();
  }
}

const cart = readCart();
updateCartCount(cart);

if (!cart) {
  if (emptyCartEl) {
    emptyCartEl.hidden = false;
  }
  if (checkoutBlockEl) {
    checkoutBlockEl.hidden = true;
  }
} else {
  const mode = cart.mode === "pickup" ? "pickup" : "delivery";

  if (addressFieldEl) {
    addressFieldEl.hidden = mode === "pickup";
  }
  if (addressRequiredHintEl) {
    addressRequiredHintEl.hidden = mode === "pickup";
  }
  if (addressInputEl && mode === "pickup") {
    addressInputEl.removeAttribute("aria-required");
  }
  if (summaryModeEl) {
    summaryModeEl.textContent = mode === "pickup" ? "Mode: Pickup" : "Mode: Delivery";
  }

  initSummary(cart, mode);

  if (formEl) {
    formEl.addEventListener("submit", async (event) => {
      event.preventDefault();
      clearFieldErrors();
      setGeneralError("");

      const selectedPayment = document.querySelector('input[name="payment"]:checked');
      const form = {
        name: nameInputEl ? nameInputEl.value : "",
        phone: phoneInputEl ? phoneInputEl.value : "",
        address: addressInputEl ? addressInputEl.value : "",
        payment: selectedPayment ? selectedPayment.value : "",
      };

      const { ok, errors } = validateCustomer(form, mode);

      setFieldError("name", errors.name || "");
      setFieldError("phone", errors.phone || "");
      setFieldError("address", errors.address || "");
      setFieldError("payment", errors.payment || "");
      if (errors.mode) {
        setGeneralError(errors.mode);
      }

      if (!ok) {
        const firstInvalid = ["name", "phone", "address", "payment", "mode"].find((field) => errors[field]);
        if (firstInvalid && firstInvalid !== "mode") {
          focusField(firstInvalid);
        } else if (firstInvalid === "mode" && generalErrorEl) {
          generalErrorEl.focus?.();
        }
        return;
      }

      if (submitButtonEl) {
        submitButtonEl.disabled = true;
        submitButtonEl.textContent = "Placing order...";
        submitButtonEl.setAttribute("aria-busy", "true");
      }
      let succeeded = false;
      try {
        const response = await fetch("/api/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(buildOrderPayload(cart, form)),
        });

        if (response.status === 201) {
          const order = await response.json().catch(() => null);
          succeeded = true;
          try {
            localStorage.removeItem("pizzaswarm.cart.v1");
          } catch {
            // Storage may be unavailable; still navigate or show success.
          }
          if (order && order.id) {
            window.location.href = "/track.html?id=" + encodeURIComponent(order.id);
          } else {
            // 201 without a usable id: show success message with link to /track.html
            if (checkoutBlockEl) {
              checkoutBlockEl.innerHTML = '<div class="card" role="status" tabindex="-1"><h2>Order placed</h2><p>Your order has been placed successfully.</p><p><a class="btn btn-primary" href="/track.html">Track your order</a></p></div>';
              checkoutBlockEl.querySelector('[role="status"]')?.focus?.();
            }
          }
          return;
        }

        if (response.status === 400) {
          const body = await response.json().catch(() => null);
          const serverError =
            body && typeof body === "object" && body.error && typeof body.error === "object"
              ? body.error
              : null;
          const message =
            serverError && typeof serverError.message === "string" && serverError.message
              ? serverError.message
              : "Could not place order. Please try again.";
          const fieldMap = {
            "customer.name": "name",
            "customer.phone": "phone",
            "customer.address": "address",
            payment: "payment",
            mode: "general",
          };
          const mapped =
            serverError && typeof serverError.field === "string"
              ? fieldMap[serverError.field]
              : undefined;
          if (mapped && mapped !== "general") {
            setFieldError(mapped, message);
            focusField(mapped);
          } else {
            setGeneralError(message);
            if (generalErrorEl) {
              generalErrorEl.focus?.();
            }
          }
          return;
        }

        setGeneralError("Could not place order. Please try again.");
        if (generalErrorEl) {
          generalErrorEl.focus?.();
        }
      } catch {
        setGeneralError("Could not place order. Please try again.");
        if (generalErrorEl) {
          generalErrorEl.focus?.();
        }
      } finally {
        if (!succeeded && submitButtonEl) {
          submitButtonEl.disabled = false;
          submitButtonEl.textContent = "Place order";
          submitButtonEl.removeAttribute("aria-busy");
        }
      }
    });
  }
}
