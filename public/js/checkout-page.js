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
const nameInputEl = document.getElementById("name");
const phoneInputEl = document.getElementById("phone");
const addressInputEl = document.getElementById("address");
const generalErrorEl = document.getElementById("general-error");
const submitButtonEl = document.getElementById("place-order-btn");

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
  const el = document.querySelector(`[data-error-for="${field}"]`);
  if (!el) {
    return;
  }
  if (message) {
    el.textContent = message;
    el.hidden = false;
  } else {
    el.textContent = "";
    el.hidden = true;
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

function describeItem(item, priceText) {
  const name = item.name || item.pizzaId || "Pizza";
  const size = item.size ? ` (${item.size})` : "";
  const extras =
    Array.isArray(item.extras) && item.extras.length > 0 ? ` + ${item.extras.join(", ")}` : "";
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

async function loadQuote(cart, mode) {
  try {
    const response = await fetch("/api/quote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: cart.items, mode }),
    });
    if (!response.ok) {
      throw new Error("Quote request failed");
    }
    const quote = await response.json();
    renderQuote(quote);
  } catch {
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
  if (summaryModeEl) {
    summaryModeEl.textContent = mode === "pickup" ? "Mode: Pickup" : "Mode: Delivery";
  }

  renderFallbackLines(cart.items);
  loadQuote(cart, mode);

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
          if (order && order.id) {
            succeeded = true;
            try {
              localStorage.removeItem("pizzaswarm.cart.v1");
            } catch {
              // Storage may be unavailable; still navigate to tracking.
            }
            window.location.href = "/track.html?id=" + encodeURIComponent(order.id);
            return;
          }
          throw new Error("Order response did not include an id");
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
          }
          return;
        }

        setGeneralError("Could not place order. Please try again.");
      } catch {
        setGeneralError("Could not place order. Please try again.");
      } finally {
        if (!succeeded && submitButtonEl) {
          submitButtonEl.disabled = false;
        }
      }
    });
  }
}
