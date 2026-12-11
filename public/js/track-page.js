import {
  stepsFor,
  currentStepIndex,
  isFinal,
  etaText,
} from "./track-logic.js";

const BASE_POLL_MS = 5000;
const MAX_POLL_MS = 60000;
const FETCH_TIMEOUT_MS = 8000;
const MAX_FAILURES_BEFORE_WARNING = 3;

const form = document.getElementById("track-form");
const input = document.getElementById("order-id");
const message = document.getElementById("track-message");
const section = document.getElementById("order-section");
const displayId = document.getElementById("order-display-id");
const statusLine = document.getElementById("order-status");
const cancelledBanner = document.getElementById("cancelled-banner");
const etaLine = document.getElementById("order-eta");
const stepsList = document.getElementById("order-steps");
const modeFact = document.getElementById("order-mode");
const paymentFact = document.getElementById("order-payment");
const totalFact = document.getElementById("order-total");
const nameRow = document.getElementById("order-name-row");
const nameFact = document.getElementById("order-name");
// Live region for status change announcements (separate from track-message
// so announcements fire even when track-message already has that text)
const liveAnnouncer = document.getElementById("live-announcer");

// --- Polling state ---
let timerId = null;
let currentId = null;
let trackToken = 0;
let isFinalStatus = false;
// Backoff state
let currentDelay = BASE_POLL_MS;
let consecutiveFailures = 0;
// Skip re-renders when nothing changed
let renderedStatus = null;
let renderedMode = null;

const STATUS_LABELS = {
  RECEIVED: "Received",
  PREPARING: "Preparing",
  BAKING: "Baking",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERED: "Delivered",
  READY_FOR_PICKUP: "Ready for pickup",
  PICKED_UP: "Picked up",
  CANCELLED: "Cancelled",
};

function labelFor(status) {
  return STATUS_LABELS[status] || status || "Unknown";
}

function formatCents(cents) {
  if (typeof cents !== "number" || !Number.isFinite(cents)) return "";
  return `${(cents / 100).toFixed(2)} €`;
}

function setMessage(text) {
  if (message) message.textContent = text || "";
}

function announce(text) {
  if (!liveAnnouncer) return;
  // Clearing first forces the screen reader to re-read even if text is the same
  liveAnnouncer.textContent = "";
  setTimeout(() => { liveAnnouncer.textContent = text; }, 50);
}

function cancelTimer() {
  if (timerId !== null) {
    clearTimeout(timerId);
    timerId = null;
  }
}

function hideOrder() {
  if (section) section.hidden = true;
  if (stepsList) stepsList.replaceChildren();
  renderedStatus = null;
  renderedMode = null;
  if (displayId) displayId.textContent = "";
  if (statusLine) statusLine.textContent = "";
  if (etaLine) etaLine.textContent = "";
  if (modeFact) modeFact.textContent = "";
  if (paymentFact) paymentFact.textContent = "";
  if (totalFact) totalFact.textContent = "";
  if (nameFact) nameFact.textContent = "";
  if (nameRow) nameRow.hidden = true;
  if (cancelledBanner) cancelledBanner.hidden = true;
  if (section) section.classList.remove("cancelled");
}

/**
 * Find the last index (within the mode's step array) that the order reached
 * before cancellation, using the history array. Returns -1 if unknown.
 */
function cancelledAtIndex(order) {
  if (!Array.isArray(order.history) || order.history.length === 0) return -1;
  const steps = stepsFor(order.mode);
  // Walk history in reverse; return the index of the last non-CANCELLED status
  for (let i = order.history.length - 1; i >= 0; i--) {
    const s = order.history[i] && order.history[i].status;
    const idx = steps.indexOf(s);
    if (idx !== -1) return idx;
  }
  return -1;
}

function makeStepItem(step, cls, isCurrent) {
  const item = document.createElement("li");
  item.className = cls;
  if (isCurrent) item.setAttribute("aria-current", "step");

  const labelSpan = document.createElement("span");
  labelSpan.textContent = labelFor(step);
  item.appendChild(labelSpan);

  if (cls === "done") {
    const check = document.createElement("span");
    check.className = "step-check";
    check.setAttribute("aria-hidden", "true");
    check.textContent = " ✓";
    item.appendChild(check);
  }

  const hidden = document.createElement("span");
  hidden.className = "visually-hidden";
  hidden.textContent = cls === "done" ? " (done)" : cls === "current" ? " (current)" : " (upcoming)";
  item.appendChild(hidden);

  return item;
}

function buildStepsList(steps, currentIndex, cancelled, lastReachedIndex) {
  if (!stepsList) return;
  stepsList.setAttribute("aria-label", "Order progress");
  stepsList.classList.toggle("cancelled", cancelled);
  stepsList.replaceChildren();

  steps.forEach((step, index) => {
    let cls = "upcoming";
    if (cancelled) {
      if (lastReachedIndex !== -1 && index <= lastReachedIndex) cls = "done";
    } else {
      if (currentIndex !== -1 && index < currentIndex) cls = "done";
      else if (index === currentIndex) cls = "current";
    }
    stepsList.appendChild(makeStepItem(step, cls, !cancelled && index === currentIndex));
  });

  if (cancelled) {
    const item = document.createElement("li");
    item.className = "current cancelled-step";
    item.setAttribute("aria-current", "step");
    const labelSpan = document.createElement("span");
    labelSpan.textContent = "Cancelled";
    item.appendChild(labelSpan);
    const hidden = document.createElement("span");
    hidden.className = "visually-hidden";
    hidden.textContent = " (current)";
    item.appendChild(hidden);
    stepsList.appendChild(item);
  }
}

function updateStepsList(steps, currentIndex, cancelled, lastReachedIndex) {
  if (!stepsList) return;
  const items = Array.from(stepsList.querySelectorAll("li"));

  steps.forEach((step, index) => {
    const item = items[index];
    if (!item) return;

    let cls = "upcoming";
    if (cancelled) {
      if (lastReachedIndex !== -1 && index <= lastReachedIndex) cls = "done";
    } else {
      if (currentIndex !== -1 && index < currentIndex) cls = "done";
      else if (index === currentIndex) cls = "current";
    }

    item.className = cls;

    if (!cancelled && index === currentIndex) {
      item.setAttribute("aria-current", "step");
    } else {
      item.removeAttribute("aria-current");
    }

    // Sync check mark
    let check = item.querySelector(".step-check");
    if (cls === "done") {
      if (!check) {
        check = document.createElement("span");
        check.className = "step-check";
        check.setAttribute("aria-hidden", "true");
        check.textContent = " ✓";
        const hiddenSpan = item.querySelector(".visually-hidden");
        if (hiddenSpan) item.insertBefore(check, hiddenSpan);
        else item.appendChild(check);
      }
    } else if (check) {
      check.remove();
    }

    // Sync visually-hidden state label
    const hiddenSpan = item.querySelector(".visually-hidden");
    if (hiddenSpan) {
      hiddenSpan.textContent = cls === "done" ? " (done)" : cls === "current" ? " (current)" : " (upcoming)";
    }
  });

  // The cancelled-step item (if present) always stays aria-current
  if (cancelled) {
    const cancelledItem = items[steps.length];
    if (cancelledItem) cancelledItem.setAttribute("aria-current", "step");
  }
}

function renderOrder(order) {
  if (!section || !stepsList) return;

  const cancelled = order.status === "CANCELLED";
  const steps = stepsFor(order.mode);
  const currentIndex = currentStepIndex(order);
  const lastReached = cancelled ? cancelledAtIndex(order) : -1;
  const statusChanged = renderedStatus !== order.status;
  const modeChanged = renderedMode !== order.mode;

  if (displayId) displayId.textContent = order.id || currentId || "";

  if (statusChanged) {
    if (statusLine) statusLine.textContent = `Status: ${labelFor(order.status)}`;
    announce(`Status: ${labelFor(order.status)}`);
  }

  if (etaLine) etaLine.textContent = etaText(order, Date.now());

  if (cancelledBanner) cancelledBanner.hidden = !cancelled;
  section.classList.toggle("cancelled", cancelled);

  // Update the step timeline
  if (modeChanged || statusChanged) {
    if (modeChanged || stepsList.children.length === 0) {
      // Rebuild entirely on mode change or first render
      buildStepsList(steps, currentIndex, cancelled, lastReached);
    } else {
      // Same mode, status changed: update classes in place
      updateStepsList(steps, currentIndex, cancelled, lastReached);
    }
    renderedStatus = order.status;
    renderedMode = order.mode;
  }

  if (modeFact) {
    modeFact.textContent =
      order.mode === "delivery" ? "Delivery"
      : order.mode === "pickup" ? "Pickup"
      : order.mode || "";
  }
  if (paymentFact) paymentFact.textContent = order.payment || "";
  if (totalFact) totalFact.textContent = formatCents(order.totalCents);

  const customerName =
    order.customer && typeof order.customer.name === "string"
      ? order.customer.name : "";
  if (nameFact && nameRow) {
    nameFact.textContent = customerName;
    nameRow.hidden = customerName === "";
  }

  section.hidden = false;
}

async function fetchOrder(id, token) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  let response;
  try {
    response = await fetch(`/api/orders/${encodeURIComponent(id)}`, {
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeoutId);
  }

  if (token !== trackToken) return;

  if (response.status === 404) {
    cancelTimer();
    isFinalStatus = true;
    hideOrder();
    setMessage("Order not found. Check the id (format PZ-XXXXXX) and try again.");
    return;
  }

  if (response.status >= 500) {
    throw new Error(`server:${response.status}`);
  }

  if (!response.ok) {
    throw new Error(`http:${response.status}`);
  }

  const order = await response.json();
  if (token !== trackToken) return;

  // Success: reset backoff
  consecutiveFailures = 0;
  currentDelay = BASE_POLL_MS;

  renderOrder(order);
  setMessage("");

  if (isFinal(order.status)) {
    isFinalStatus = true;
    cancelTimer();
  }
}

function scheduleNext(id, token, delay) {
  cancelTimer();
  if (isFinalStatus) return;
  timerId = setTimeout(() => {
    if (token !== trackToken || isFinalStatus) return;
    if (document.hidden) return; // paused; visibilitychange will resume
    fetchOrder(id, token)
      .then(() => scheduleNext(id, token, BASE_POLL_MS))
      .catch((err) => {
        if (token !== trackToken) return;
        consecutiveFailures += 1;
        currentDelay = Math.min(currentDelay * 2, MAX_POLL_MS);
        if (consecutiveFailures >= MAX_FAILURES_BEFORE_WARNING) {
          const kind = err.name === "AbortError"
            ? "network (request timed out)"
            : err.message.startsWith("server:")
              ? `server (${err.message.replace("server:", "HTTP ")})`
              : "network";
          setMessage(`Connection lost, retrying — ${kind} error.`);
        } else {
          setMessage("Could not reach the server. Retrying…");
        }
        scheduleNext(id, token, currentDelay);
      });
  }, delay);
}

function track(id) {
  cancelTimer();
  currentId = id;
  isFinalStatus = false;
  consecutiveFailures = 0;
  currentDelay = BASE_POLL_MS;
  renderedStatus = null;
  renderedMode = null;
  const token = ++trackToken;

  setMessage("Loading…");

  if (document.hidden) return; // will start when visible

  fetchOrder(id, token)
    .then(() => scheduleNext(id, token, BASE_POLL_MS))
    .catch((err) => {
      if (token !== trackToken) return;
      consecutiveFailures += 1;
      currentDelay = Math.min(currentDelay * 2, MAX_POLL_MS);
      const kind = err.name === "AbortError"
        ? "network (request timed out)"
        : err.message.startsWith("server:")
          ? `server (${err.message.replace("server:", "HTTP ")})`
          : "network";
      setMessage(`Could not reach the server — ${kind} error. Retrying…`);
      scheduleNext(id, token, currentDelay);
    });
}

// Pause polling while document is hidden; resume with an immediate fetch on visibility
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    cancelTimer();
  } else if (currentId && !isFinalStatus) {
    const token = trackToken;
    fetchOrder(currentId, token)
      .then(() => scheduleNext(currentId, token, BASE_POLL_MS))
      .catch((err) => {
        if (token !== trackToken) return;
        consecutiveFailures += 1;
        currentDelay = Math.min(currentDelay * 2, MAX_POLL_MS);
        setMessage("Could not reach the server. Retrying…");
        scheduleNext(currentId, token, currentDelay);
      });
  }
});

if (form && input) {
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const id = input.value.trim();
    cancelTimer();
    hideOrder();
    if (!id) {
      currentId = null;
      trackToken += 1;
      isFinalStatus = false;
      setMessage("Enter your order id to track it.");
      return;
    }
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("id", id);
      window.history.replaceState(null, "", url.toString());
    } catch {
      // URL update is optional
    }
    track(id);
  });
}

const initialId = new URLSearchParams(window.location.search).get("id");
if (initialId && input) {
  input.value = initialId;
  track(initialId);
} else {
  setMessage("Enter your order id to track it.");
}
