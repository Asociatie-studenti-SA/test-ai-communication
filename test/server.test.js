// PizzaSwarm HTTP server tests (SPEC sections 6-7), against server/app.js.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { loadMenu } from "../server/pricing.js";
import { createOrderStore } from "../server/orders.js";
import { createApp } from "../server/app.js";

const INDEX_JS = fileURLToPath(new URL("../server/index.js", import.meta.url));
const SPEC_ITEMS = [{ pizzaId: "pepperoni", size: "L", extras: ["cheese"], qty: 2 }];
const VALID_CUSTOMER = {
  name: "Ana Pop",
  phone: "+40 712 345 678",
  address: "Str. Lunga 5, Brasov",
};

test("HTTP server (app.js)", async (t) => {
  const menu = loadMenu();
  const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), "pizzaswarm-s3-"));
  const publicDir = path.join(tmp, "public");
  await fs.promises.mkdir(path.join(publicDir, "css"), { recursive: true });
  await fs.promises.mkdir(path.join(publicDir, "js"), { recursive: true });
  await fs.promises.writeFile(path.join(publicDir, "index.html"), "<h1>home</h1>");
  await fs.promises.writeFile(path.join(publicDir, "hello.html"), "<h1>hello</h1>");
  await fs.promises.writeFile(path.join(publicDir, "css", "site.css"), "body { color: red; }");
  await fs.promises.writeFile(path.join(publicDir, "js", "site.js"), "console.log('site');");
  // Outside publicDir: must never be served.
  await fs.promises.writeFile(path.join(tmp, "secret.txt"), "top-secret");

  const ordersFile = path.join(tmp, "orders.json");
  const store = createOrderStore({ file: ordersFile });
  const handler = createApp({ menu, store, kitchenKey: "test-key", publicDir });
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;

  t.after(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(() => resolve()));
    await fs.promises.rm(tmp, { recursive: true, force: true });
  });

  async function req(method, pathname, { body, rawBody, contentType, headers } = {}) {
    const hdrs = { ...(headers || {}) };
    let payload;
    if (rawBody !== undefined) payload = rawBody;
    else if (body !== undefined) payload = JSON.stringify(body);
    if (payload !== undefined && contentType !== undefined) {
      hdrs["Content-Type"] = contentType;
    } else if (body !== undefined) {
      hdrs["Content-Type"] = "application/json";
    }
    const res = await fetch(`http://127.0.0.1:${port}${pathname}`, {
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
    return { status: res.status, json, text, headers: res.headers };
  }

  // Raw request with a literal path (fetch/URL normalizes dot segments) and
  // full control over the body: `chunks` are written one by one, and writing
  // stops as soon as the response arrives. Socket errors after the response
  // (the server may close or reset an oversized upload) are expected.
  function rawRequest(pathname, { method = "GET", headers = {}, chunks = [], chunkDelayMs = 0 } = {}) {
    return new Promise((resolve, reject) => {
      let responded = false;
      const r = http.request({ host: "127.0.0.1", port, path: pathname, method, headers }, (res) => {
        responded = true;
        const received = [];
        res.on("data", (c) => received.push(c));
        res.on("error", () => {});
        res.on("end", () => {
          const text = Buffer.concat(received).toString("utf8");
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            json = null;
          }
          resolve({ status: res.statusCode, text, json, headers: res.headers });
        });
      });
      r.on("error", (err) => {
        if (!responded) reject(err);
      });
      (async () => {
        for (const chunk of chunks) {
          if (responded || r.destroyed) return;
          if (!r.write(chunk)) await new Promise((done) => r.once("drain", done));
          await new Promise((done) => (chunkDelayMs > 0 ? setTimeout(done, chunkDelayMs) : setImmediate(done)));
        }
        if (!responded && !r.destroyed) r.end();
      })();
      if (chunks.length === 0 && headers["Content-Length"] === undefined) r.end();
      else r.flushHeaders();
    });
  }

  const rawReq = (pathname) => rawRequest(pathname);

  const baseOrder = () => ({
    customer: { ...VALID_CUSTOMER },
    mode: "delivery",
    payment: "cash",
    items: SPEC_ITEMS.map((i) => ({ ...i, extras: [...i.extras] })),
  });

  async function createOrderViaApi(overrides = {}) {
    const body = baseOrder();
    for (const [key, value] of Object.entries(overrides)) {
      if (key === "customer") body.customer = { ...body.customer, ...value };
      else body[key] = value;
    }
    const res = await req("POST", "/api/orders", { body });
    assert.equal(res.status, 201, res.text);
    return res.json;
  }

  function assertError(res, status, code, field = null) {
    assert.equal(res.status, status, res.text);
    assert.ok(res.json && res.json.error, res.text);
    assert.deepEqual(Object.keys(res.json.error).sort(), ["code", "field", "message"]);
    assert.equal(res.json.error.code, code);
    assert.equal(typeof res.json.error.message, "string");
    assert.ok(res.json.error.message.length > 0);
    assert.equal(res.json.error.field, field);
  }

  const KEY = { "x-kitchen-key": "test-key" };

  await t.test("GET /api/menu returns the menu", async () => {
    const res = await req("GET", "/api/menu");
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.currency, "EUR");
    assert.equal(res.json.pizzas.length, 6);
    assert.equal(res.json.sizes.length, 3);
    assert.equal(res.json.extras.length, 6);
  });

  await t.test("POST /api/quote: SPEC example totals 2900/0/2900", async () => {
    const res = await req("POST", "/api/quote", {
      body: { items: SPEC_ITEMS, mode: "delivery" },
    });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.subtotalCents, 2900);
    assert.equal(res.json.deliveryFeeCents, 0);
    assert.equal(res.json.totalCents, 2900);
    assert.equal(res.json.lines[0].unitCents, 1450);
    assert.equal(res.json.lines[0].lineCents, 2900);
  });

  await t.test("POST /api/quote: below free-delivery threshold charges 250", async () => {
    const res = await req("POST", "/api/quote", {
      body: {
        items: [{ pizzaId: "margherita", size: "M", extras: [], qty: 1 }],
        mode: "delivery",
      },
    });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.subtotalCents, 800);
    assert.equal(res.json.deliveryFeeCents, 250);
    assert.equal(res.json.totalCents, 1050);
  });

  await t.test("POST /api/quote: pickup fee is 0", async () => {
    const res = await req("POST", "/api/quote", {
      body: {
        items: [{ pizzaId: "margherita", size: "M", extras: [], qty: 1 }],
        mode: "pickup",
      },
    });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.subtotalCents, 800);
    assert.equal(res.json.deliveryFeeCents, 0);
    assert.equal(res.json.totalCents, 800);
  });

  await t.test("POST /api/quote: BAD_MODE -> 400 field mode", async () => {
    const res = await req("POST", "/api/quote", {
      body: { items: SPEC_ITEMS, mode: "bike" },
    });
    assertError(res, 400, "BAD_MODE", "mode");
  });

  await t.test("POST /api/quote: UNKNOWN_PIZZA -> 400 field items", async () => {
    const res = await req("POST", "/api/quote", {
      body: {
        items: [{ pizzaId: "nope", size: "M", extras: [], qty: 1 }],
        mode: "delivery",
      },
    });
    assertError(res, 400, "UNKNOWN_PIZZA", "items");
  });

  await t.test("POST /api/orders delivery -> 201 order shape, persisted", async () => {
    const res = await req("POST", "/api/orders", { body: baseOrder() });
    assert.equal(res.status, 201, res.text);
    const order = res.json;
    assert.match(order.id, /^PZ-[A-HJ-NP-Z2-9]{6}$/);
    assert.equal(order.status, "RECEIVED");
    assert.equal(order.etaMinutes, 40);
    assert.equal(order.mode, "delivery");
    assert.equal(order.payment, "cash");
    assert.equal(order.customer.name, "Ana Pop");
    assert.equal(order.customer.phone, "+40 712 345 678");
    assert.equal(order.customer.address, "Str. Lunga 5, Brasov");
    assert.equal(order.subtotalCents, 2900);
    assert.equal(order.deliveryFeeCents, 0);
    assert.equal(order.totalCents, 2900);
    assert.equal(order.history.length, 1);
    assert.equal(order.history[0].status, "RECEIVED");
    assert.ok(fs.existsSync(ordersFile), "orders file should exist after create");
    const persisted = JSON.parse(await fs.promises.readFile(ordersFile, "utf8"));
    assert.ok(persisted.some((o) => o.id === order.id));
  });

  await t.test("POST /api/orders pickup -> 201, eta 20, address null despite sent address", async () => {
    const body = baseOrder();
    body.mode = "pickup";
    body.payment = "card";
    // customer.address is a valid delivery address; pickup must null it.
    const res = await req("POST", "/api/orders", { body });
    assert.equal(res.status, 201, res.text);
    assert.equal(res.json.mode, "pickup");
    assert.equal(res.json.etaMinutes, 20);
    assert.equal(res.json.customer.address, null);
    assert.equal(res.json.status, "RECEIVED");
  });

  await t.test("validation: BAD_NAME for one-char name", async () => {
    const body = baseOrder();
    body.customer.name = "A";
    const res = await req("POST", "/api/orders", { body });
    assertError(res, 400, "BAD_NAME", "customer.name");
  });

  await t.test("validation: BAD_PHONE for non-numeric phone (field customer.phone)", async () => {
    const body = baseOrder();
    body.customer.phone = "abc";
    const res = await req("POST", "/api/orders", { body });
    assertError(res, 400, "BAD_PHONE", "customer.phone");
    assert.deepEqual(Object.keys(res.json.error).sort(), ["code", "field", "message"]);
  });

  await t.test("validation: BAD_PHONE for 16-digit phone (digit count > 15)", async () => {
    const body = baseOrder();
    body.customer.phone = "1234567890123456";
    const res = await req("POST", "/api/orders", { body });
    assertError(res, 400, "BAD_PHONE", "customer.phone");
  });

  await t.test("validation: BAD_ADDRESS for short delivery address", async () => {
    const body = baseOrder();
    body.customer.address = "Str.";
    const res = await req("POST", "/api/orders", { body });
    assertError(res, 400, "BAD_ADDRESS", "customer.address");
  });

  await t.test("validation: BAD_ADDRESS for missing delivery address", async () => {
    const body = baseOrder();
    delete body.customer.address;
    const res = await req("POST", "/api/orders", { body });
    assertError(res, 400, "BAD_ADDRESS", "customer.address");
  });

  await t.test("validation: BAD_MODE on POST /api/orders", async () => {
    const body = baseOrder();
    body.mode = "bike";
    const res = await req("POST", "/api/orders", { body });
    assertError(res, 400, "BAD_MODE", "mode");
  });

  await t.test("validation: BAD_PAYMENT for bitcoin", async () => {
    const body = baseOrder();
    body.payment = "bitcoin";
    const res = await req("POST", "/api/orders", { body });
    assertError(res, 400, "BAD_PAYMENT", "payment");
  });

  await t.test("validation precedence: bad mode + bad name -> BAD_MODE", async () => {
    const body = baseOrder();
    body.mode = "bike";
    body.customer.name = "A";
    const res = await req("POST", "/api/orders", { body });
    assertError(res, 400, "BAD_MODE", "mode");
  });

  await t.test("validation: pickup with missing address -> 201", async () => {
    const body = baseOrder();
    body.mode = "pickup";
    delete body.customer.address;
    const res = await req("POST", "/api/orders", { body });
    assert.equal(res.status, 201, res.text);
    assert.equal(res.json.customer.address, null);
  });

  await t.test("validation: pickup with garbage address -> 201, address null", async () => {
    const body = baseOrder();
    body.mode = "pickup";
    body.customer.address = 12345;
    const res = await req("POST", "/api/orders", { body });
    assert.equal(res.status, 201, res.text);
    assert.equal(res.json.customer.address, null);
  });

  await t.test("BAD_JSON for malformed JSON body", async () => {
    const res = await req("POST", "/api/quote", {
      rawBody: "{nope",
      contentType: "application/json",
    });
    assertError(res, 400, "BAD_JSON");
    assert.match(res.json.error.message, /valid JSON/);
  });

  await t.test("BAD_JSON for empty body and non-object JSON", async () => {
    const empty = await req("POST", "/api/orders", {
      rawBody: "   ",
      contentType: "application/json",
    });
    assertError(empty, 400, "BAD_JSON");
    const arr = await req("POST", "/api/quote", {
      rawBody: "[1,2]",
      contentType: "application/json",
    });
    assertError(arr, 400, "BAD_JSON");
  });

  await t.test("415 for non-JSON Content-Type on POST /api/quote", async () => {
    const res = await req("POST", "/api/quote", {
      rawBody: JSON.stringify({ mode: "delivery", items: SPEC_ITEMS }),
      contentType: "text/plain",
    });
    assertError(res, 415, "UNSUPPORTED_MEDIA_TYPE");
  });

  await t.test("413 for JSON body over 64 KB", async () => {
    const res = await req("POST", "/api/quote", {
      body: { mode: "delivery", items: SPEC_ITEMS, pad: "x".repeat(70000) },
    });
    assertError(res, 413, "PAYLOAD_TOO_LARGE");
  });

  await t.test("GET /api/orders/:id -> 200 existing, 404 unknown", async () => {
    const order = await createOrderViaApi();
    const ok = await req("GET", `/api/orders/${order.id}`);
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.json.id, order.id);
    const missing = await req("GET", "/api/orders/PZ-XXXXXX");
    assertError(missing, 404, "NOT_FOUND");
    assert.equal(missing.json.error.message, "Order not found");
  });

  await t.test("kitchen auth: GET /api/orders without/with wrong key -> 401", async () => {
    const noKey = await req("GET", "/api/orders");
    assertError(noKey, 401, "UNAUTHORIZED");
    const wrong = await req("GET", "/api/orders", {
      headers: { "x-kitchen-key": "wrong-key" },
    });
    assertError(wrong, 401, "UNAUTHORIZED");
  });

  await t.test("kitchen list: correct key -> 200 newest-first, ?status= filter works", async () => {
    const order = await createOrderViaApi();
    const res = await req("GET", "/api/orders", { headers: KEY });
    assert.equal(res.status, 200, res.text);
    assert.ok(Array.isArray(res.json));
    assert.ok(res.json.length >= 1);
    assert.equal(res.json[0].id, order.id, "newest order first");

    const filtered = await req("GET", "/api/orders?status=RECEIVED", { headers: KEY });
    assert.equal(filtered.status, 200, filtered.text);
    assert.ok(Array.isArray(filtered.json));
    assert.ok(filtered.json.length >= 1);
    assert.ok(filtered.json.every((o) => o.status === "RECEIVED"));
    assert.ok(filtered.json.some((o) => o.id === order.id));
  });

  await t.test("advance: no key 401, unknown id with key 404, full flow to DELIVERED, then 409", async () => {
    const unknownId = "PZ-XXXXXX";
    const noKeyUnknown = await req("POST", `/api/orders/${unknownId}/advance`);
    assertError(noKeyUnknown, 401, "UNAUTHORIZED");

    const order = await createOrderViaApi();
    const noKey = await req("POST", `/api/orders/${order.id}/advance`);
    assertError(noKey, 401, "UNAUTHORIZED");

    const unknown = await req("POST", `/api/orders/${unknownId}/advance`, { headers: KEY });
    assertError(unknown, 404, "NOT_FOUND");

    // POSTs with NO body and no Content-Type must work.
    const expected = ["PREPARING", "BAKING", "OUT_FOR_DELIVERY", "DELIVERED"];
    let current = order;
    for (const status of expected) {
      const res = await req("POST", `/api/orders/${order.id}/advance`, { headers: KEY });
      assert.equal(res.status, 200, res.text);
      current = res.json;
      assert.equal(current.status, status);
    }
    assert.equal(current.status, "DELIVERED");

    const again = await req("POST", `/api/orders/${order.id}/advance`, { headers: KEY });
    assertError(again, 409, "FINAL_STATUS");
  });

  await t.test("cancel: from RECEIVED -> 200 CANCELLED, advancing cancelled -> 409 FINAL_STATUS", async () => {
    const order = await createOrderViaApi();
    const res = await req("POST", `/api/orders/${order.id}/cancel`, { headers: KEY });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.status, "CANCELLED");

    const adv = await req("POST", `/api/orders/${order.id}/advance`, { headers: KEY });
    assertError(adv, 409, "FINAL_STATUS");
  });

  await t.test("cancel: BAKING order -> 409 CANNOT_CANCEL", async () => {
    const order = await createOrderViaApi();
    await req("POST", `/api/orders/${order.id}/advance`, { headers: KEY }); // PREPARING
    const baking = await req("POST", `/api/orders/${order.id}/advance`, { headers: KEY });
    assert.equal(baking.json.status, "BAKING");
    const res = await req("POST", `/api/orders/${order.id}/cancel`, { headers: KEY });
    assertError(res, 409, "CANNOT_CANCEL");
  });

  await t.test("cancel: DELIVERED order -> 409 CANNOT_CANCEL", async () => {
    const order = await createOrderViaApi();
    for (let i = 0; i < 4; i += 1) {
      await req("POST", `/api/orders/${order.id}/advance`, { headers: KEY });
    }
    const res = await req("POST", `/api/orders/${order.id}/cancel`, { headers: KEY });
    assertError(res, 409, "CANNOT_CANCEL");
  });

  await t.test("cancel: unknown id with key -> 404, no key -> 401", async () => {
    const unknown = await req("POST", "/api/orders/PZ-XXXXXX/cancel", { headers: KEY });
    assertError(unknown, 404, "NOT_FOUND");
    const order = await createOrderViaApi();
    const noKey = await req("POST", `/api/orders/${order.id}/cancel`);
    assertError(noKey, 401, "UNAUTHORIZED");
    const noKeyUnknown = await req("POST", "/api/orders/PZ-XXXXXX/cancel");
    assertError(noKeyUnknown, 401, "UNAUTHORIZED");
  });

  await t.test("nosniff header on JSON, error and static responses", async () => {
    const responses = [
      await req("GET", "/api/menu"),
      await req("GET", "/api/orders"),
      await req("GET", "/nope.html"),
      await req("GET", "/"),
      await req("GET", "/css/site.css"),
    ];
    for (const res of responses) {
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    }
  });

  await t.test("404 for an unknown order does not echo the id", async () => {
    const id = "PZ-<script>";
    const res = await req("GET", `/api/orders/${encodeURIComponent(id)}`);
    assertError(res, 404, "NOT_FOUND");
    assert.ok(!res.text.includes("script"), res.text);
    const advance = await req("POST", "/api/orders/PZ-ZZZZZZ/advance", { headers: KEY });
    assertError(advance, 404, "NOT_FOUND");
    assert.ok(!advance.text.includes("PZ-ZZZZZZ"), advance.text);
  });

  await t.test("kitchen auth: empty, same-length and prefix keys -> 401", async () => {
    for (const key of ["", "test-kez", "test-ke", "TEST-KEY", "test-key-2"]) {
      const res = await rawRequest("/api/orders", { headers: { "x-kitchen-key": key } });
      assertError(res, 401, "UNAUTHORIZED");
    }
  });

  await t.test("malformed request target -> 400 BAD_REQUEST", async () => {
    for (const target of ["//[", "/api/orders/%E0%A4%A", "/%E0%A4%A.html", "/css/%zz.css"]) {
      const res = await rawRequest(target);
      assertError(res, 400, "BAD_REQUEST");
    }
    const advance = await rawRequest("/api/orders/%E0%A4%A/advance", {
      method: "POST",
      headers: KEY,
    });
    assertError(advance, 400, "BAD_REQUEST");
  });

  const line = (overrides = {}) => ({ pizzaId: "margherita", size: "M", extras: [], qty: 1, ...overrides });
  const PRICING_CASES = [
    ["EMPTY_ORDER", []],
    ["EMPTY_ORDER", undefined],
    ["TOO_MANY_LINES", Array.from({ length: 21 }, () => line())],
    ["UNKNOWN_PIZZA", [line({ pizzaId: "nope" })]],
    ["BAD_SIZE", [line({ size: "XL" })]],
    ["UNKNOWN_EXTRA", [line({ extras: ["gold"] })]],
    ["DUPLICATE_EXTRA", [line({ extras: ["cheese", "cheese"] })]],
    ["TOO_MANY_EXTRAS", [line({ extras: ["cheese", "mushrooms", "olives", "jalapenos", "ham", "rucola", "cheese"] })]],
    ["BAD_QTY", [line({ qty: 0 })]],
    ["BAD_QTY", [line({ qty: 21 })]],
    ["BAD_QTY", [line({ qty: 1.5 })]],
  ];

  await t.test("every PricingError code over HTTP on /api/quote and /api/orders", async () => {
    for (const [code, items] of PRICING_CASES) {
      const quote = await req("POST", "/api/quote", { body: { items, mode: "delivery" } });
      assertError(quote, 400, code, "items");
      const body = { ...baseOrder(), items };
      const order = await req("POST", "/api/orders", { body });
      assertError(order, 400, code, "items");
    }
    // BAD_MODE is caught by validation before pricing, with field "mode".
    const quote = await req("POST", "/api/quote", { body: { items: [line()], mode: "drone" } });
    assertError(quote, 400, "BAD_MODE", "mode");
    const order = await req("POST", "/api/orders", { body: { ...baseOrder(), mode: "drone" } });
    assertError(order, 400, "BAD_MODE", "mode");
  });

  async function postCustomer(customer, mode = "delivery") {
    const body = { ...baseOrder(), mode, customer: { ...VALID_CUSTOMER, ...customer } };
    return req("POST", "/api/orders", { body });
  }

  await t.test("SPEC 6 name boundaries: 2 and 60 ok, 1 and 61 fail, padding trimmed", async () => {
    for (const name of ["Al", "N".repeat(60), `  ${"N".repeat(60)}  `]) {
      const res = await postCustomer({ name });
      assert.equal(res.status, 201, res.text);
      assert.equal(res.json.customer.name, name.trim());
    }
    for (const name of ["A", "N".repeat(61), "  A  ", 42]) {
      assertError(await postCustomer({ name }), 400, "BAD_NAME", "customer.name");
    }
  });

  await t.test("SPEC 6 phone boundaries: 7 and 15 digits ok, 6 and 16 fail, padding trimmed", async () => {
    for (const phone of ["1234567", "+123456789012345", "+40 712 345 678", "  0712345678  "]) {
      const res = await postCustomer({ phone });
      assert.equal(res.status, 201, res.text);
      assert.equal(res.json.customer.phone, phone.trim());
    }
    for (const phone of ["123456", "1234567890123456", "+12 34-56789", "12 34 56", "++1234567"]) {
      assertError(await postCustomer({ phone }), 400, "BAD_PHONE", "customer.phone");
    }
  });

  await t.test("SPEC 6 address boundaries: 5 and 200 ok, 4 and 201 fail, padding trimmed", async () => {
    for (const address of ["Str 5", "A".repeat(200), `   ${"A".repeat(200)}   `]) {
      const res = await postCustomer({ address });
      assert.equal(res.status, 201, res.text);
      assert.equal(res.json.customer.address, address.trim());
    }
    for (const address of ["Str5", "A".repeat(201), "   Str5   ", ""]) {
      assertError(await postCustomer({ address }), 400, "BAD_ADDRESS", "customer.address");
    }
    const pickup = await postCustomer({ address: "x" }, "pickup");
    assert.equal(pickup.status, 201, pickup.text);
    assert.equal(pickup.json.customer.address, null);
  });

  await t.test("415 for non-JSON Content-Type on POST /api/orders", async () => {
    const res = await req("POST", "/api/orders", {
      rawBody: JSON.stringify(baseOrder()),
      contentType: "text/plain",
    });
    assertError(res, 415, "UNSUPPORTED_MEDIA_TYPE");
    const missing = await rawRequest("/api/orders", {
      method: "POST",
      chunks: [JSON.stringify(baseOrder())],
    });
    assertError(missing, 415, "UNSUPPORTED_MEDIA_TYPE");
  });

  // A valid order body padded with spaces to exactly `size` bytes.
  function orderBodyOfSize(size) {
    const json = JSON.stringify(baseOrder());
    return json + " ".repeat(size - Buffer.byteLength(json));
  }

  await t.test("body size boundary on /api/orders: 65536 bytes ok, 65537 -> 413", async () => {
    const atLimit = await req("POST", "/api/orders", {
      rawBody: orderBodyOfSize(65536),
      contentType: "application/json",
    });
    assert.equal(atLimit.status, 201, atLimit.text);
    const overLimit = await req("POST", "/api/orders", {
      rawBody: orderBodyOfSize(65537),
      contentType: "application/json",
    });
    assertError(overLimit, 413, "PAYLOAD_TOO_LARGE");
  });

  await t.test("413 by Content-Length is sent at once, before the body, with Connection: close", async () => {
    // No body is written: the reply must not wait for it.
    const res = await rawRequest("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": "70000" },
    });
    assertError(res, 413, "PAYLOAD_TOO_LARGE");
    assert.equal(res.headers.connection, "close");
  });

  await t.test("413 for a chunked body that grows past 64 KB while streaming", async () => {
    const chunks = Array.from({ length: 20 }, () => "x".repeat(8192));
    const res = await rawRequest("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      chunks,
      chunkDelayMs: 5,
    });
    assertError(res, 413, "PAYLOAD_TOO_LARGE");
    assert.equal(res.headers.connection, "close");
    const after = await req("GET", "/api/menu");
    assert.equal(after.status, 200, "server keeps serving after a streamed 413");
  });

  await t.test("client abort mid-body ends quietly: no 500, nothing logged", async (tt) => {
    const logged = tt.mock.method(console, "error", () => {});
    await new Promise((resolve) => {
      const r = http.request({
        host: "127.0.0.1",
        port,
        path: "/api/orders",
        method: "POST",
        headers: { "Content-Type": "application/json", "Content-Length": "1000" },
      });
      r.on("error", () => resolve());
      r.on("response", () => assert.fail("no response expected for an aborted request"));
      r.write('{"mode":', () => setTimeout(() => r.destroy(), 50));
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(logged.mock.callCount(), 0);
    const after = await req("GET", "/api/menu");
    assert.equal(after.status, 200);
  });

  async function advanceTo(id, count) {
    let res;
    for (let i = 0; i < count; i += 1) {
      res = await req("POST", `/api/orders/${id}/advance`, { headers: KEY });
      assert.equal(res.status, 200, res.text);
    }
    return res.json;
  }

  await t.test("pickup flow: RECEIVED -> ... -> PICKED_UP, then 409 FINAL_STATUS", async () => {
    const order = await createOrderViaApi({ mode: "pickup" });
    const statuses = [];
    for (let i = 0; i < 4; i += 1) statuses.push((await advanceTo(order.id, 1)).status);
    assert.deepEqual(statuses, ["PREPARING", "BAKING", "READY_FOR_PICKUP", "PICKED_UP"]);
    const tracked = await req("GET", `/api/orders/${order.id}`);
    assert.deepEqual(
      tracked.json.history.map((h) => h.status),
      ["RECEIVED", "PREPARING", "BAKING", "READY_FOR_PICKUP", "PICKED_UP"],
    );
    const again = await req("POST", `/api/orders/${order.id}/advance`, { headers: KEY });
    assertError(again, 409, "FINAL_STATUS");
  });

  await t.test("cancel from PREPARING -> 200, cancel twice -> 409 CANNOT_CANCEL", async () => {
    const order = await createOrderViaApi();
    assert.equal((await advanceTo(order.id, 1)).status, "PREPARING");
    const first = await req("POST", `/api/orders/${order.id}/cancel`, { headers: KEY });
    assert.equal(first.status, 200, first.text);
    assert.equal(first.json.status, "CANCELLED");
    const second = await req("POST", `/api/orders/${order.id}/cancel`, { headers: KEY });
    assertError(second, 409, "CANNOT_CANCEL");
  });

  await t.test("unknown route and wrong method -> 404 NOT_FOUND", async () => {
    const res = await req("GET", "/api/nope");
    assertError(res, 404, "NOT_FOUND");
    assert.equal(res.json.error.message, "Not found");
    const del = await req("DELETE", "/api/menu");
    assertError(del, 404, "NOT_FOUND");
  });

  await t.test("static: /, /hello.html, /css/site.css, /js/site.js served with types", async () => {
    const home = await req("GET", "/");
    assert.equal(home.status, 200, home.text);
    assert.match(home.headers.get("content-type"), /text\/html/);
    assert.match(home.text, /home/);

    const hello = await req("GET", "/hello.html");
    assert.equal(hello.status, 200, hello.text);
    assert.match(hello.headers.get("content-type"), /text\/html/);
    assert.match(hello.text, /hello/);

    const css = await req("GET", "/css/site.css");
    assert.equal(css.status, 200, css.text);
    assert.match(css.headers.get("content-type"), /text\/css/);

    const js = await req("GET", "/js/site.js");
    assert.equal(js.status, 200, js.text);
    assert.match(js.headers.get("content-type"), /text\/javascript/);
  });

  await t.test("static: missing page and non-public path -> 404", async () => {
    const missing = await req("GET", "/nope.html");
    assertError(missing, 404, "NOT_FOUND");
    const serverFile = await req("GET", "/server/app.js");
    assertError(serverFile, 404, "NOT_FOUND");
    assert.ok(!serverFile.text.includes("createApp"));
  });

  await t.test("static: path traversal via raw requests -> 404 without leaking secret", async () => {
    const attempts = [
      "/../secret.txt",
      "/%2e%2e/secret.txt",
      "/css/../../secret.txt",
      "/%2e%2e%2fsecret.txt",
      "/css/%2e%2e%2f%2e%2e%2fsecret.txt",
    ];
    for (const p of attempts) {
      const res = await rawReq(p);
      assert.equal(res.status, 404, `${p}: ${res.text}`);
      assert.ok(!res.text.includes("top-secret"), `${p} leaked secret`);
    }
  });
});

// Runs `node server/index.js` with the given env. Resolves `ready` with the
// port once it logs "listening"; `exited` resolves with { code, stdout, stderr }.
function startIndex(env) {
  const child = spawn(process.execPath, [INDEX_JS], {
    env: { ...process.env, PORT: "0", KITCHEN_KEY: "spawn-key", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stderr.on("data", (c) => (stderr += c));
  const ready = new Promise((resolve) => {
    child.stdout.on("data", (c) => {
      stdout += c;
      const match = stdout.match(/listening on http:\/\/localhost:(\d+)/);
      if (match) resolve(Number(match[1]));
    });
  });
  const exited = new Promise((resolve) => {
    child.on("exit", (code) => resolve({ code, stdout, stderr }));
  });
  return { child, ready, exited };
}

const errorLines = (stderr) => stderr.split("\n").filter((l) => l.trim() !== "");

test("server/index.js process", async (t) => {
  const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), "pizzaswarm-s3-index-"));
  t.after(() => fs.promises.rm(tmp, { recursive: true, force: true }));

  await t.test("serves the API with a temp DATA_FILE and exits 0 on SIGTERM after persisting", async () => {
    const dataFile = path.join(tmp, "orders.json");
    const { child, ready, exited } = startIndex({ DATA_FILE: dataFile });
    const port = await ready;
    const base = `http://127.0.0.1:${port}`;

    const menu = await fetch(`${base}/api/menu`);
    assert.equal(menu.status, 200);
    assert.equal(menu.headers.get("x-content-type-options"), "nosniff");
    const created = await fetch(`${base}/api/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ customer: VALID_CUSTOMER, mode: "delivery", payment: "cash", items: SPEC_ITEMS }),
    });
    assert.equal(created.status, 201);
    const order = await created.json();
    const advanced = await fetch(`${base}/api/orders/${order.id}/advance`, {
      method: "POST",
      headers: { "X-Kitchen-Key": "spawn-key" },
    });
    assert.equal(advanced.status, 200);

    if (process.platform === "win32") {
      // On win32, child.kill() calls TerminateProcess rather than delivering POSIX SIGTERM.
      child.kill();
      await exited;
    } else {
      child.kill("SIGTERM");
      const { code, stderr } = await exited;
      assert.equal(code, 0, stderr);
      assert.equal(stderr, "");
    }
    const persisted = JSON.parse(await fs.promises.readFile(dataFile, "utf8"));
    assert.equal(persisted.find((o) => o.id === order.id).status, "PREPARING");
  });

  await t.test("exits 0 on SIGINT", { skip: process.platform === "win32" }, async () => {
    const { child, ready, exited } = startIndex({ DATA_FILE: path.join(tmp, "sigint.json") });
    await ready;
    child.kill("SIGINT");
    assert.equal((await exited).code, 0);
  });

  await t.test("corrupt DATA_FILE: one clear line on stderr, exit 1", async () => {
    const dataFile = path.join(tmp, "corrupt.json");
    await fs.promises.writeFile(dataFile, "{not json");
    const { code, stderr } = await startIndex({ DATA_FILE: dataFile }).exited;
    assert.equal(code, 1);
    const lines = errorLines(stderr);
    assert.equal(lines.length, 1, stderr);
    assert.match(lines[0], /^PizzaSwarm: cannot load DATA_FILE .*corrupt\.json/);
  });

  await t.test("port in use: one clear line on stderr, exit 1", async () => {
    const blocker = http.createServer();
    await new Promise((resolve) => blocker.listen(0, resolve));
    const { port } = blocker.address();
    try {
      const { code, stderr } = await startIndex({
        PORT: String(port),
        DATA_FILE: path.join(tmp, "busy.json"),
      }).exited;
      assert.equal(code, 1);
      assert.deepEqual(errorLines(stderr), [`PizzaSwarm: port ${port} is already in use`]);
    } finally {
      await new Promise((resolve) => blocker.close(resolve));
    }
  });
});
