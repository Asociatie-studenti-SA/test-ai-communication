// PizzaSwarm HTTP server tests (SPEC sections 6-7), against server/app.js.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import { loadMenu } from "../server/pricing.js";
import { createOrderStore } from "../server/orders.js";
import { createApp } from "../server/app.js";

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

  // Raw request with a literal path (fetch/URL normalizes dot segments).
  function rawReq(pathname) {
    return new Promise((resolve, reject) => {
      const r = http.request({ host: "127.0.0.1", port, path: pathname, method: "GET" }, (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            text: Buffer.concat(chunks).toString("utf8"),
            headers: res.headers,
          }),
        );
      });
      r.on("error", reject);
      r.end();
    });
  }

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

  function assertError(res, status, code, field) {
    assert.equal(res.status, status, res.text);
    assert.ok(res.json && res.json.error, res.text);
    assert.equal(res.json.error.code, code);
    assert.equal(typeof res.json.error.message, "string");
    assert.ok(res.json.error.message.length > 0);
    if (field !== undefined) assert.equal(res.json.error.field, field);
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
    assert.equal(missing.json.error.message, "Order not found: PZ-XXXXXX");
    assert.equal(missing.json.error.field, undefined);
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
