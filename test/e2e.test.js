// PizzaSwarm end-to-end tests against a live `node server/index.js` process.

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const KITCHEN_KEY = "e2e-secret";

let tmpDir;
let dataFile;
let serverProc;
let baseUrl;
let port;

async function jsonReq(method, pathname, { body, headers = {}, rawBody, contentType } = {}) {
  const hdrs = { ...headers };
  let payload;
  if (rawBody !== undefined) {
    payload = rawBody;
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
  }
  if (payload !== undefined) {
    if (contentType !== undefined) hdrs["Content-Type"] = contentType;
    else if (!hdrs["Content-Type"]) hdrs["Content-Type"] = "application/json";
  }
  const res = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers: hdrs,
    body: payload,
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, text, json };
}

function rawGet(pathname) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: pathname, method: "GET" }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end();
  });
}

before(async () => {
  tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "pizzaswarm-e2e-"));
  dataFile = path.join(tmpDir, "orders.json");
  serverProc = spawn(process.execPath, ["server/index.js"], {
    cwd: REPO_ROOT,
    env: { ...process.env, PORT: "0", DATA_FILE: dataFile, KITCHEN_KEY },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stdout = "";
  let stderr = "";
  serverProc.stderr.on("data", (d) => {
    stderr += d;
  });

  port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Server failed to start within 10s. stdout=${stdout} stderr=${stderr}`));
    }, 10_000);
    timer.unref();

    serverProc.stdout.on("data", (d) => {
      stdout += d;
      const match = stdout.match(/listening on http:\/\/localhost:(\d+)/);
      if (match) {
        clearTimeout(timer);
        resolve(Number(match[1]));
      }
    });
    serverProc.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited early with code ${code}. stderr=${stderr}`));
    });
  });

  baseUrl = `http://127.0.0.1:${port}`;
});

after(async () => {
  if (serverProc && serverProc.exitCode === null) {
    const exited = new Promise((resolve) => serverProc.once("exit", resolve));
    serverProc.kill();
    const fallback = setTimeout(() => {
      if (serverProc.exitCode === null) serverProc.kill("SIGKILL");
    }, 3000);
    fallback.unref();
    await exited;
    clearTimeout(fallback);
  }
  if (tmpDir) {
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
  }
});

test("E2E: GET /api/menu returns full menu and nosniff header", async () => {
  const res = await jsonReq("GET", "/api/menu");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.json.currency, "EUR");
  assert.equal(res.json.sizes.length, 3);
  assert.equal(res.json.pizzas.length, 6);
  assert.equal(res.json.extras.length, 6);
});

test("E2E: POST /api/quote computes integer-cent totals for delivery and pickup", async () => {
  const below = await jsonReq("POST", "/api/quote", {
    body: { items: [{ pizzaId: "margherita", size: "M", extras: [], qty: 1 }], mode: "delivery" },
  });
  assert.equal(below.status, 200);
  assert.equal(below.json.subtotalCents, 800);
  assert.equal(below.json.deliveryFeeCents, 250);
  assert.equal(below.json.totalCents, 1050);

  const free = await jsonReq("POST", "/api/quote", {
    body: { items: [{ pizzaId: "pepperoni", size: "L", extras: ["cheese"], qty: 2 }], mode: "delivery" },
  });
  assert.equal(free.status, 200);
  assert.equal(free.json.subtotalCents, 2900);
  assert.equal(free.json.deliveryFeeCents, 0);
  assert.equal(free.json.totalCents, 2900);

  const pickup = await jsonReq("POST", "/api/quote", {
    body: { items: [{ pizzaId: "margherita", size: "S", extras: [], qty: 1 }], mode: "pickup" },
  });
  assert.equal(pickup.status, 200);
  assert.equal(pickup.json.subtotalCents, 640);
  assert.equal(pickup.json.deliveryFeeCents, 0);
  assert.equal(pickup.json.totalCents, 640);
});

test("E2E: full delivery lifecycle, kitchen auth, and 409 status guards", async () => {
  const created = await jsonReq("POST", "/api/orders", {
    body: {
      customer: { name: "Ana Pop", phone: "+40 712 345 678", address: "Str. Lunga 5, Brasov" },
      mode: "delivery",
      payment: "cash",
      items: [{ pizzaId: "pepperoni", size: "L", extras: ["cheese"], qty: 2 }],
    },
  });
  assert.equal(created.status, 201, created.text);
  const order = created.json;
  assert.match(order.id, /^PZ-[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(order.status, "RECEIVED");
  assert.equal(order.etaMinutes, 40);
  assert.equal(order.totalCents, 2900);

  const tracked = await jsonReq("GET", `/api/orders/${order.id}`);
  assert.equal(tracked.status, 200);
  assert.equal(tracked.json.id, order.id);

  assert.equal((await jsonReq("GET", "/api/orders")).status, 401);
  assert.equal(
    (await jsonReq("GET", "/api/orders", { headers: { "X-Kitchen-Key": "wrong" } })).status,
    401,
  );

  const keyHdr = { "X-Kitchen-Key": KITCHEN_KEY };
  const list = await jsonReq("GET", "/api/orders?status=RECEIVED", { headers: keyHdr });
  assert.equal(list.status, 200);
  assert.ok(list.json.some((o) => o.id === order.id));

  for (const expected of ["PREPARING", "BAKING", "OUT_FOR_DELIVERY", "DELIVERED"]) {
    const adv = await jsonReq("POST", `/api/orders/${order.id}/advance`, { headers: keyHdr });
    assert.equal(adv.status, 200, adv.text);
    assert.equal(adv.json.status, expected);
    if (expected === "BAKING") {
      const cancelLate = await jsonReq("POST", `/api/orders/${order.id}/cancel`, { headers: keyHdr });
      assert.equal(cancelLate.status, 409);
      assert.equal(cancelLate.json.error.code, "CANNOT_CANCEL");
    }
  }

  const advFinal = await jsonReq("POST", `/api/orders/${order.id}/advance`, { headers: keyHdr });
  assert.equal(advFinal.status, 409);
  assert.equal(advFinal.json.error.code, "FINAL_STATUS");
  const cancelFinal = await jsonReq("POST", `/api/orders/${order.id}/cancel`, { headers: keyHdr });
  assert.equal(cancelFinal.status, 409);
  assert.equal(cancelFinal.json.error.code, "CANNOT_CANCEL");
});

test("E2E: pickup lifecycle, cancel flow, and DATA_FILE persistence", async () => {
  const keyHdr = { "X-Kitchen-Key": KITCHEN_KEY };
  const pickupRes = await jsonReq("POST", "/api/orders", {
    body: {
      customer: { name: "Ion Ionescu", phone: "0722334455", address: "Should Be Ignored" },
      mode: "pickup",
      payment: "card",
      items: [{ pizzaId: "veggie", size: "M", extras: ["olives"], qty: 1 }],
    },
  });
  assert.equal(pickupRes.status, 201);
  const pickupId = pickupRes.json.id;
  assert.equal(pickupRes.json.customer.address, null);
  assert.equal(pickupRes.json.etaMinutes, 20);
  assert.equal(pickupRes.json.deliveryFeeCents, 0);

  for (const expected of ["PREPARING", "BAKING", "READY_FOR_PICKUP", "PICKED_UP"]) {
    const adv = await jsonReq("POST", `/api/orders/${pickupId}/advance`, { headers: keyHdr });
    assert.equal(adv.status, 200);
    assert.equal(adv.json.status, expected);
  }

  const toCancel = await jsonReq("POST", "/api/orders", {
    body: {
      customer: { name: "Maria Radu", phone: "0733445566" },
      mode: "pickup",
      payment: "cash",
      items: [{ pizzaId: "margherita", size: "S", extras: [], qty: 1 }],
    },
  });
  assert.equal(toCancel.status, 201);
  const cancel1 = await jsonReq("POST", `/api/orders/${toCancel.json.id}/cancel`, { headers: keyHdr });
  assert.equal(cancel1.status, 200);
  assert.equal(cancel1.json.status, "CANCELLED");

  const cancel2 = await jsonReq("POST", `/api/orders/${toCancel.json.id}/cancel`, { headers: keyHdr });
  assert.equal(cancel2.status, 409);
  assert.equal(cancel2.json.error.code, "CANNOT_CANCEL");

  const persisted = JSON.parse(await fs.promises.readFile(dataFile, "utf8"));
  assert.equal(persisted.find((o) => o.id === pickupId)?.status, "PICKED_UP");
  assert.equal(persisted.find((o) => o.id === toCancel.json.id)?.status, "CANCELLED");
});

test("E2E: error codes 400, 404, 413, 415", async () => {
  const badName = await jsonReq("POST", "/api/orders", {
    body: {
      customer: { name: "A", phone: "0712345678", address: "Str. Lunga 5" },
      mode: "delivery",
      payment: "cash",
      items: [{ pizzaId: "margherita", size: "M", extras: [], qty: 1 }],
    },
  });
  assert.equal(badName.status, 400);
  assert.equal(badName.json.error.code, "BAD_NAME");
  assert.equal(badName.json.error.field, "customer.name");

  const badPhone = await jsonReq("POST", "/api/orders", {
    body: {
      customer: { name: "Ana Pop", phone: "123", address: "Str. Lunga 5" },
      mode: "delivery",
      payment: "cash",
      items: [{ pizzaId: "margherita", size: "M", extras: [], qty: 1 }],
    },
  });
  assert.equal(badPhone.status, 400);
  assert.equal(badPhone.json.error.code, "BAD_PHONE");
  assert.equal(badPhone.json.error.field, "customer.phone");

  const badAddr = await jsonReq("POST", "/api/orders", {
    body: {
      customer: { name: "Ana Pop", phone: "0712345678", address: "ab" },
      mode: "delivery",
      payment: "cash",
      items: [{ pizzaId: "margherita", size: "M", extras: [], qty: 1 }],
    },
  });
  assert.equal(badAddr.status, 400);
  assert.equal(badAddr.json.error.code, "BAD_ADDRESS");
  assert.equal(badAddr.json.error.field, "customer.address");

  const badJson = await jsonReq("POST", "/api/quote", {
    rawBody: "{invalid",
    contentType: "application/json",
  });
  assert.equal(badJson.status, 400);
  assert.equal(badJson.json.error.code, "BAD_JSON");

  const emptyOrder = await jsonReq("POST", "/api/quote", {
    body: { items: [], mode: "delivery" },
  });
  assert.equal(emptyOrder.status, 400);
  assert.equal(emptyOrder.json.error.code, "EMPTY_ORDER");
  assert.equal(emptyOrder.json.error.field, "items");

  const missing = await jsonReq("GET", "/api/orders/PZ-NONE99");
  assert.equal(missing.status, 404);
  assert.equal(missing.json.error.code, "NOT_FOUND");

  const wrongMedia = await jsonReq("POST", "/api/quote", {
    rawBody: '{"items":[],"mode":"delivery"}',
    contentType: "text/plain",
  });
  assert.equal(wrongMedia.status, 415);
  assert.equal(wrongMedia.json.error.code, "UNSUPPORTED_MEDIA_TYPE");

  const tooBig = await jsonReq("POST", "/api/quote", {
    rawBody: `{"mode":"delivery","items":[],"pad":"${"x".repeat(66_000)}"}`,
    contentType: "application/json",
  });
  assert.equal(tooBig.status, 413);
  assert.equal(tooBig.json.error.code, "PAYLOAD_TOO_LARGE");
});

test("E2E: static HTML/CSS/JS assets served with nosniff and traversal blocked", async () => {
  const assets = [
    ["/", /text\/html/],
    ["/checkout.html", /text\/html/],
    ["/track.html", /text\/html/],
    ["/kitchen.html", /text\/html/],
    ["/css/base.css", /text\/css/],
    ["/css/menu.css", /text\/css/],
    ["/css/checkout.css", /text\/css/],
    ["/css/track.css", /text\/css/],
    ["/css/kitchen.css", /text\/css/],
    ["/js/cart.js", /text\/javascript/],
    ["/js/format.js", /text\/javascript/],
    ["/js/menu-logic.js", /text\/javascript/],
    ["/js/menu-page.js", /text\/javascript/],
    ["/js/checkout-logic.js", /text\/javascript/],
    ["/js/checkout-page.js", /text\/javascript/],
    ["/js/track-logic.js", /text\/javascript/],
    ["/js/track-page.js", /text\/javascript/],
    ["/js/kitchen-logic.js", /text\/javascript/],
    ["/js/kitchen-page.js", /text\/javascript/],
  ];

  for (const [assetPath, typeRe] of assets) {
    const res = await fetch(`${baseUrl}${assetPath}`);
    assert.equal(res.status, 200, assetPath);
    assert.match(res.headers.get("content-type") || "", typeRe, assetPath);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff", assetPath);
    await res.body?.cancel();
  }

  const traversal = await rawGet("/../package.json");
  assert.equal(traversal.status, 404);
  assert.ok(!traversal.text.includes("pizzaswarm"));
});
