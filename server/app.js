// PizzaSwarm HTTP app (SPEC section 7).
// createApp() returns a node:http request handler.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { priceOrder, PricingError } from "./pricing.js";
import {
  ValidationError,
  validateCustomer,
  validateMode,
  validatePayment,
} from "./validate.js";
import { OrderError } from "./orders.js";

const MAX_BODY_BYTES = 65536;

const STATIC_CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

class HttpError extends Error {
  constructor(status, code, message, field) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function sendError(res, status, code, message, field) {
  const error = { code, message };
  if (field !== undefined) error.field = field;
  sendJson(res, status, { error });
}

async function readJsonBody(req) {
  const contentType = (req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    throw new HttpError(415, "UNSUPPORTED_MEDIA_TYPE", "Content-Type must be application/json");
  }

  const declaredLength = Number(req.headers["content-length"]);
  let tooLarge = Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES;

  const chunks = [];
  let total = 0;
  // Always drain the request stream to its end (discarding once the limit is
  // exceeded) so oversized bodies get a clean 413 response instead of a reset.
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) tooLarge = true;
    if (total <= MAX_BODY_BYTES) chunks.push(chunk);
  }
  if (tooLarge) {
    throw new HttpError(413, "PAYLOAD_TOO_LARGE", "Request body exceeds 65536 bytes");
  }

  const text = Buffer.concat(chunks).toString("utf8");
  if (text.trim() === "") {
    throw new HttpError(400, "BAD_JSON", "Request body must be valid JSON");
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new HttpError(400, "BAD_JSON", "Request body must be valid JSON");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new HttpError(400, "BAD_JSON", "Request body must be a valid JSON object");
  }
  return parsed;
}

function decodeSegment(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function createApp({ menu, store, kitchenKey = "kitchen", publicDir } = {}) {
  const resolvedPublicDir =
    publicDir !== undefined
      ? path.resolve(publicDir)
      : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "public");

  function requireKitchenKey(req, res) {
    if (req.headers["x-kitchen-key"] !== kitchenKey) {
      sendError(res, 401, "UNAUTHORIZED", "Missing or invalid kitchen key");
      return false;
    }
    return true;
  }

  function sendOrderError(res, err, id) {
    if (err instanceof OrderError) {
      if (err.code === "NOT_FOUND") {
        sendError(res, 404, err.code, err.message);
      } else {
        // FINAL_STATUS and CANNOT_CANCEL both map to 409.
        sendError(res, 409, err.code, err.message);
      }
      return true;
    }
    return false;
  }

  async function handleStatic(req, res, pathname) {
    let decoded;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      sendError(res, 404, "NOT_FOUND", "Not found");
      return;
    }

    const servable =
      decoded === "/" ||
      decoded.startsWith("/css/") ||
      decoded.startsWith("/js/") ||
      /^\/[^/]+\.html$/.test(decoded);
    if (!servable) {
      sendError(res, 404, "NOT_FOUND", "Not found");
      return;
    }

    let resolved;
    try {
      resolved =
        decoded === "/"
          ? path.resolve(resolvedPublicDir, "index.html")
          : path.resolve(resolvedPublicDir, "." + decoded);
    } catch {
      sendError(res, 404, "NOT_FOUND", "Not found");
      return;
    }
    if (
      resolved !== resolvedPublicDir &&
      !resolved.startsWith(resolvedPublicDir + path.sep)
    ) {
      sendError(res, 404, "NOT_FOUND", "Not found");
      return;
    }

    let stat;
    try {
      stat = await fs.promises.stat(resolved);
    } catch {
      sendError(res, 404, "NOT_FOUND", "Not found");
      return;
    }
    if (!stat.isFile()) {
      sendError(res, 404, "NOT_FOUND", "Not found");
      return;
    }

    let data;
    try {
      data = await fs.promises.readFile(resolved);
    } catch {
      sendError(res, 404, "NOT_FOUND", "Not found");
      return;
    }
    const contentType =
      STATIC_CONTENT_TYPES[path.extname(resolved).toLowerCase()] || "application/octet-stream";
    res.writeHead(200, {
      "Content-Type": contentType,
      "Content-Length": data.length,
    });
    res.end(data);
  }

  return async function handler(req, res) {
    try {
      const url = new URL(req.url, "http://localhost");
      let pathname = url.pathname;
      while (pathname.length > 1 && pathname.endsWith("/")) {
        pathname = pathname.slice(0, -1);
      }
      const method = req.method;

      // GET /api/menu
      if (method === "GET" && pathname === "/api/menu") {
        sendJson(res, 200, menu);
        return;
      }

      // POST /api/quote
      if (method === "POST" && pathname === "/api/quote") {
        try {
          const body = await readJsonBody(req);
          const mode = validateMode(body.mode);
          const priced = priceOrder(menu, body.items, mode);
          sendJson(res, 200, priced);
        } catch (err) {
          if (err instanceof HttpError) throw err;
          if (err instanceof ValidationError) {
            sendError(res, 400, err.code, err.message, err.field);
            return;
          }
          if (err instanceof PricingError) {
            sendError(res, 400, err.code, err.message, "items");
            return;
          }
          throw err;
        }
        return;
      }

      // POST /api/orders
      if (method === "POST" && pathname === "/api/orders") {
        try {
          const body = await readJsonBody(req);
          const mode = validateMode(body.mode);
          const customer = validateCustomer(body.customer, mode);
          const payment = validatePayment(body.payment);
          const priced = priceOrder(menu, body.items, mode);
          const order = await store.create({ customer, mode, payment, priced });
          sendJson(res, 201, order);
        } catch (err) {
          if (err instanceof HttpError) throw err;
          if (err instanceof ValidationError) {
            sendError(res, 400, err.code, err.message, err.field);
            return;
          }
          if (err instanceof PricingError) {
            sendError(res, 400, err.code, err.message, "items");
            return;
          }
          throw err;
        }
        return;
      }

      // Kitchen: GET /api/orders (list). Auth before anything else.
      if (method === "GET" && pathname === "/api/orders") {
        if (!requireKitchenKey(req, res)) return;
        const status = url.searchParams.get("status");
        const orders =
          status === null || status === "" ? store.list() : store.list({ status });
        sendJson(res, 200, orders);
        return;
      }

      // Kitchen: POST /api/orders/:id/advance and /cancel.
      const advanceMatch =
        method === "POST" ? pathname.match(/^\/api\/orders\/([^/]+)\/advance$/) : null;
      const cancelMatch =
        method === "POST" ? pathname.match(/^\/api\/orders\/([^/]+)\/cancel$/) : null;
      if (advanceMatch || cancelMatch) {
        if (!requireKitchenKey(req, res)) return;
        const id = decodeSegment((advanceMatch || cancelMatch)[1]);
        try {
          const order = advanceMatch
            ? await store.advance(id)
            : await store.cancel(id);
          sendJson(res, 200, order);
        } catch (err) {
          if (sendOrderError(res, err, id)) return;
          throw err;
        }
        return;
      }

      // GET /api/orders/:id (single segment)
      const orderMatch =
        method === "GET" ? pathname.match(/^\/api\/orders\/([^/]+)$/) : null;
      if (orderMatch) {
        const id = decodeSegment(orderMatch[1]);
        const order = store.get(id);
        if (order === null || order === undefined) {
          sendError(res, 404, "NOT_FOUND", `Order not found: ${id}`);
          return;
        }
        sendJson(res, 200, order);
        return;
      }

      // Static files (GET only; other methods fall through to 404 below).
      if (method === "GET") {
        await handleStatic(req, res, pathname);
        return;
      }

      // Anything else: unknown path, wrong method on a known path, other /api/*.
      sendError(res, 404, "NOT_FOUND", "Not found");
    } catch (err) {
      if (err instanceof HttpError) {
        if (!res.headersSent) {
          sendError(
            res,
            err.status,
            err.code,
            err.message,
            err.field !== undefined ? err.field : undefined,
          );
        }
        return;
      }
      console.error(err);
      if (!res.headersSent) {
        sendError(res, 500, "INTERNAL", "Internal server error");
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  };
}
