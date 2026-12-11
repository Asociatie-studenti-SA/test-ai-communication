import {
  openOrders,
  groupByStatus,
  nextStatus,
  canCancel,
  actionLabel,
} from "./kitchen-logic.js";

const KITCHEN_KEY_STORAGE = "pizzaswarm.kitchenKey";
const CART_STORAGE = "pizzaswarm.cart.v1";
const POLL_MS = 5000;
const LATE_AFTER_MIN = 15;
const CANCEL_CONFIRM_MS = 4000;
const ACTION_ERROR_MS = 8000;

const keyBlock = document.getElementById("kitchen-key-block");
const keyInput = document.getElementById("kitchen-key");
const useKeyButton = document.getElementById("use-key");
const alertEl = document.getElementById("kitchen-alert");
const ordersEl = document.getElementById("orders");
const emptyEl = document.getElementById("no-open-orders");

let kitchenKey = "";
let pollTimer = null;
// Guards against overlapping GET /api/orders requests.
let loading = false;
// Order ids with a POST (advance/cancel) in flight; their cards render disabled.
const inFlight = new Set();
// Last successful order list, kept so an unparseable poll body can keep it.
let lastOrders = [];
// When set, hideAlert() leaves action errors on screen until this time passes.
let actionErrorUntil = 0;

function getStoredKey() {
  try {
    return sessionStorage.getItem(KITCHEN_KEY_STORAGE) || "";
  } catch {
    return "";
  }
}

function storeKey(key) {
  try {
    sessionStorage.setItem(KITCHEN_KEY_STORAGE, key);
  } catch {
    // Storage may be unavailable; the in-memory key still works.
  }
}

function clearStoredKey() {
  try {
    sessionStorage.removeItem(KITCHEN_KEY_STORAGE);
  } catch {
    // Nothing to do if storage is unavailable.
  }
}

// Show a transient action error (409 etc.) that survives the next poll.
function showActionError(message) {
  actionErrorUntil = Date.now() + ACTION_ERROR_MS;
  if (!alertEl) return;
  alertEl.textContent = message;
  alertEl.hidden = false;
}

// Show a non-sticky alert (load problem, empty key).
function showAlert(message) {
  if (!alertEl) return;
  alertEl.textContent = message;
  alertEl.hidden = false;
}

// Clear the alert unless a recent action error is still within its window.
function hideAlert() {
  if (!alertEl) return;
  if (actionErrorUntil > Date.now()) return;
  actionErrorUntil = 0;
  alertEl.textContent = "";
  alertEl.hidden = true;
}

// Force-clear the alert regardless of any action-error window.
function clearAlert() {
  actionErrorUntil = 0;
  if (!alertEl) return;
  alertEl.textContent = "";
  alertEl.hidden = true;
}

function formatCents(cents) {
  const value = Number(cents);
  if (!Number.isFinite(value)) return "";
  return `${(value / 100).toFixed(2)} €`;
}

function formatTime(value) {
  if (value === null || value === undefined || value === "") return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString();
}

// Whole minutes since createdAt, or null when the timestamp is unusable.
function waitingMinutes(createdAt) {
  if (createdAt === null || createdAt === undefined || createdAt === "") return null;
  const created = new Date(createdAt).getTime();
  if (Number.isNaN(created)) return null;
  const diffMs = Date.now() - created;
  if (diffMs < 0) return 0;
  return Math.floor(diffMs / 60000);
}

function humanStatus(status) {
  const text = String(status || "Unknown").replace(/_/g, " ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function createEl(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null && text !== undefined) node.textContent = text;
  return node;
}

function updateCartCount() {
  const countEl = document.querySelector("[data-cart-count]");
  if (!countEl) return;
  let count = 0;
  try {
    const raw = localStorage.getItem(CART_STORAGE);
    if (raw) {
      const cart = JSON.parse(raw);
      const items = cart && Array.isArray(cart.items) ? cart.items : [];
      for (const item of items) {
        const qty = item && Number.isFinite(Number(item.qty)) ? Number(item.qty) : 0;
        count += qty;
      }
    }
  } catch {
    count = 0;
  }
  countEl.textContent = String(count);
}

function stopPolling() {
  if (pollTimer !== null) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function startPolling() {
  stopPolling();
  pollTimer = setInterval(() => {
    void loadOrders();
  }, POLL_MS);
}

function showKeyForm() {
  if (keyInput) {
    try {
      keyInput.focus();
      keyInput.select();
    } catch {
      // Focusing is best-effort.
    }
  }
}

// A 401 means the key is wrong or missing: drop it everywhere, clear the
// rendered customer data and ask for the key again.
function handleUnauthorized() {
  stopPolling();
  kitchenKey = "";
  clearStoredKey();
  inFlight.clear();
  lastOrders = [];
  if (ordersEl) ordersEl.replaceChildren();
  if (emptyEl) emptyEl.hidden = true;
  if (keyInput) keyInput.value = "";
  clearAlert();
  showAlert("401 — kitchen key invalid or missing. Enter the kitchen key and try again.");
  showKeyForm();
}

async function readErrorMessage(response) {
  try {
    const data = await response.json();
    if (data && data.error && typeof data.error.message === "string" && data.error.message) {
      return data.error.message;
    }
  } catch {
    // Non-JSON error bodies are ignored.
  }
  return null;
}

function lineText(line) {
  if (!line || typeof line !== "object") return "";
  const parts = [];
  const name = line.name || line.pizzaId || "Item";
  parts.push(String(name));
  if (line.size) parts.push(`(${line.size})`);
  if (Array.isArray(line.extras) && line.extras.length > 0) {
    const extras = line.extras.map((extra) => {
      if (typeof extra === "string") return extra;
      if (extra && typeof extra === "object") return String(extra.name || extra.id || "");
      return String(extra || "");
    }).filter(Boolean);
    if (extras.length > 0) parts.push(extras.join(", "));
  }
  if (line.qty !== null && line.qty !== undefined && line.qty !== "") {
    parts.push(`×${line.qty}`);
  }
  if (Number.isFinite(Number(line.lineCents)) && line.lineCents !== null && line.lineCents !== undefined && line.lineCents !== "") {
    parts.push(formatCents(line.lineCents));
  }
  return parts.filter(Boolean).join(" ");
}

function renderOrders(orders) {
  if (!ordersEl) return;
  const open = openOrders(Array.isArray(orders) ? orders : []);
  ordersEl.replaceChildren();

  if (open.length === 0) {
    if (emptyEl) emptyEl.hidden = false;
    return;
  }
  if (emptyEl) emptyEl.hidden = true;

  const groups = groupByStatus(orders);
  for (const status of Object.keys(groups)) {
    const groupOrders = groups[status];
    const section = createEl("section", "order-group");
    section.dataset.status = status;
    const heading = createEl(
      "h2",
      "order-group-heading",
      `${humanStatus(status)} (${groupOrders.length})`,
    );
    section.appendChild(heading);

    const cards = createEl("div", "order-cards");
    for (const order of groupOrders) {
      cards.appendChild(renderOrderCard(order));
    }
    section.appendChild(cards);
    ordersEl.appendChild(section);
  }
}

function renderOrderCard(order) {
  const safeOrder = order && typeof order === "object" ? order : {};
  const id = safeOrder.id ? String(safeOrder.id) : "";
  const busy = id !== "" && inFlight.has(id);

  const card = createEl("article", "card order-card");
  if (id) card.dataset.orderId = id;
  if (busy) card.classList.add("is-busy");

  card.appendChild(createEl("h3", "order-id", id || "Unknown order"));

  const minutes = waitingMinutes(safeOrder.createdAt);
  if (minutes !== null) {
    const late = minutes >= LATE_AFTER_MIN;
    const age = createEl(
      "p",
      `order-age${late ? " order-age-late" : ""}`,
      `Waiting ${minutes} min`,
    );
    card.appendChild(age);
  }

  const metaParts = [];
  if (safeOrder.mode) metaParts.push(String(safeOrder.mode));
  if (safeOrder.status) metaParts.push(humanStatus(safeOrder.status));
  if (metaParts.length > 0) {
    card.appendChild(createEl("p", "order-meta", metaParts.join(" · ")));
  }

  const created = formatTime(safeOrder.createdAt);
  if (created) {
    card.appendChild(createEl("p", "order-created", `Created: ${created}`));
  }

  const customer = safeOrder.customer && typeof safeOrder.customer === "object" ? safeOrder.customer : null;
  if (customer) {
    const customerParts = [];
    if (customer.name) customerParts.push(String(customer.name));
    if (customer.phone) customerParts.push(String(customer.phone));
    if (customerParts.length > 0) {
      card.appendChild(createEl("p", "order-customer", customerParts.join(" · ")));
    }
    if (customer.address) {
      card.appendChild(createEl("p", "order-address", String(customer.address)));
    }
  }

  if (Array.isArray(safeOrder.lines) && safeOrder.lines.length > 0) {
    const linesList = createEl("ul", "order-lines");
    for (const line of safeOrder.lines) {
      const text = lineText(line);
      if (text) linesList.appendChild(createEl("li", "order-line", text));
    }
    if (linesList.childNodes.length > 0) card.appendChild(linesList);
  }

  if (Number.isFinite(Number(safeOrder.totalCents)) && safeOrder.totalCents !== null && safeOrder.totalCents !== undefined && safeOrder.totalCents !== "") {
    card.appendChild(createEl("p", "order-total", `Total: ${formatCents(safeOrder.totalCents)}`));
  }

  if (safeOrder.etaMinutes !== null && safeOrder.etaMinutes !== undefined && safeOrder.etaMinutes !== "" && Number.isFinite(Number(safeOrder.etaMinutes))) {
    card.appendChild(createEl("p", "order-eta", `ETA: ${safeOrder.etaMinutes} min`));
  }

  appendActions(card, safeOrder, busy);
  return card;
}

function appendActions(card, order, busy) {
  const label = actionLabel(order);
  const showCancel = canCancel(order);
  // actionLabel is null exactly when there is no next status, so testing the
  // label alone is enough; no separate nextStatus check is needed.
  if (label === null && !showCancel) return;

  const actions = createEl("div", "order-actions");

  if (label !== null) {
    const advanceButton = createEl("button", "btn btn-primary advance-button", label);
    advanceButton.type = "button";
    advanceButton.disabled = busy;
    advanceButton.addEventListener("click", () => {
      void postAction(order, "advance");
    });
    actions.appendChild(advanceButton);
  }

  if (showCancel) {
    actions.appendChild(buildCancelButton(order, busy));
  }

  card.appendChild(actions);
}

// Two-step cancel: first tap arms "Really cancel?" for CANCEL_CONFIRM_MS,
// second tap within that window posts the cancel.
function buildCancelButton(order, busy) {
  const button = createEl("button", "btn btn-danger cancel-button", "Cancel");
  button.type = "button";
  button.disabled = busy;
  let armed = false;
  let timer = null;

  function disarm() {
    armed = false;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    button.textContent = "Cancel";
    button.classList.remove("is-armed");
  }

  button.addEventListener("click", () => {
    if (armed) {
      disarm();
      void postAction(order, "cancel");
      return;
    }
    armed = true;
    button.textContent = "Really cancel?";
    button.classList.add("is-armed");
    timer = setTimeout(disarm, CANCEL_CONFIRM_MS);
  });

  return button;
}

async function loadOrders() {
  if (!kitchenKey) return;
  // Guard against overlapping polls / reloads.
  if (loading) return;
  loading = true;
  try {
    let response;
    try {
      response = await fetch("/api/orders", {
        headers: { "X-Kitchen-Key": kitchenKey },
      });
    } catch {
      showAlert("Could not load orders. Check your connection and try again.");
      return;
    }

    if (response.status === 401) {
      handleUnauthorized();
      return;
    }
    if (!response.ok) {
      showAlert(`Could not load orders (status ${response.status}). Try again shortly.`);
      return;
    }

    let data;
    try {
      data = await response.json();
    } catch {
      // A 200 with an unparseable body keeps the previous list visible.
      showAlert("Received a malformed response. Showing the last known orders.");
      renderOrders(lastOrders);
      return;
    }

    if (!Array.isArray(data)) {
      showAlert("Received an unexpected response. Showing the last known orders.");
      renderOrders(lastOrders);
      return;
    }

    lastOrders = data;
    hideAlert();
    renderOrders(data);
  } finally {
    loading = false;
  }
}

async function postAction(order, action) {
  const id = order && order.id ? String(order.id) : "";
  if (!id) return;
  if (inFlight.has(id)) return;
  if (!kitchenKey) {
    showActionError("Enter the kitchen key first.");
    return;
  }

  // A fresh tap replaces any lingering action error.
  clearAlert();
  inFlight.add(id);
  renderOrders(lastOrders);

  const url = action === "cancel"
    ? `/api/orders/${encodeURIComponent(id)}/cancel`
    : `/api/orders/${encodeURIComponent(id)}/advance`;

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "X-Kitchen-Key": kitchenKey },
    });

    if (response.status === 401) {
      handleUnauthorized();
      return;
    }

    if (!response.ok) {
      const serverMessage = await readErrorMessage(response);
      const fallback = action === "cancel"
        ? "Cannot cancel this order."
        : "Cannot advance this order.";
      showActionError(serverMessage || fallback);
      return;
    }
  } catch {
    showActionError(`Could not ${action} order. Check your connection and try again.`);
    return;
  } finally {
    inFlight.delete(id);
  }

  await loadOrders();
}

function handleUseKey() {
  const value = keyInput ? keyInput.value.trim() : "";
  if (!value) {
    showAlert("Enter the kitchen key first.");
    showKeyForm();
    return;
  }
  kitchenKey = value;
  storeKey(value);
  clearAlert();
  startPolling();
  void loadOrders();
}

updateCartCount();

if (useKeyButton) {
  useKeyButton.addEventListener("click", handleUseKey);
}
if (keyInput) {
  keyInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      handleUseKey();
    }
  });
}

const storedKey = getStoredKey();
if (storedKey) {
  kitchenKey = storedKey;
  if (keyInput) keyInput.value = storedKey;
  startPolling();
  void loadOrders();
}
