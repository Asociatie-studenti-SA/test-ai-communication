// PizzaSwarm HTTP app (SPEC section 7).
// createApp() returns a node:http request handler.

import crypto from "node:crypto";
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

const CLIENT_ABORT_CODES = new Set(["ECONNRESET", "ECONNABORTED", "EPIPE", "ERR_STREAM_PREMATURE_CLOSE"]);

class HttpError extends Error {
  // closeConnection: reply with "Connection: close".
  // destroyRequest: also destroy the request once the reply is sent (body left unread).
  constructor(status, code, message, { field = null, closeConnection = false, destroyRequest = false } = {}) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
    this.field = field;
    this.closeConnection = closeConnection;
    this.destroyRequest = destroyRequest;
  }
}

// The client went away before the request finished; nothing can be sent back.
class ClientAbortError extends Error {
  constructor() {
    super("Client aborted the request");
    this.name = "ClientAbortError";
  }
}

const notFound = (message = "Not found") => new HttpError(404, "NOT_FOUND", message);
const badRequestTarget = () => new HttpError(400, "BAD_REQUEST", "Malformed request target");
const payloadTooLarge = (destroyRequest) =>
  new HttpError(413, "PAYLOAD_TOO_LARGE", `Request body exceeds ${MAX_BODY_BYTES} bytes`, {
    closeConnection: true,
    destroyRequest,
  });
const badJson = (message = "Request body must be valid JSON") => new HttpError(400, "BAD_JSON", message);

function sendJson(res, status, value, extraHeaders = {}) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    ...extraHeaders,
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function sendError(res, status, code, message, field = null, extraHeaders = {}) {
  sendJson(res, status, { error: { code, message, field } }, extraHeaders);
}

function isClientAbort(err) {
  return err instanceof ClientAbortError || CLIENT_ABORT_CODES.has(err?.code);
}

function sendFailure(req, res, err) {
  if (isClientAbort(err)) {
    res.destroy();
    return;
  }
  if (res.headersSent) {
    console.error(err);
    res.destroy();
    return;
  }
  if (err instanceof HttpError) {
    const headers = err.closeConnection ? { Connection: "close" } : {};
    if (err.destroyRequest) {
      res.once("finish", () => {
        req.socket?.end();
        setTimeout(() => req.destroy(), 50).unref();
      });
    }
    sendError(res, err.status, err.code, err.message, err.field, headers);
    return;
  }
  if (err instanceof ValidationError) {
    sendError(res, 400, err.code, err.message, err.field);
    return;
  }
  if (err instanceof PricingError) {
    sendError(res, 400, err.code, err.message, "items");
    return;
  }
  if (err instanceof OrderError) {
    if (err.code === "NOT_FOUND") sendError(res, 404, err.code, "Order not found");
    else sendError(res, 409, err.code, err.message); // FINAL_STATUS, CANNOT_CANCEL
    return;
  }
  console.error(err);
  sendError(res, 500, "INTERNAL", "Internal server error");
}

function requireJsonContentType(req) {
  const contentType = (req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    throw new HttpError(415, "UNSUPPORTED_MEDIA_TYPE", "Content-Type must be application/json");
  }
}

function requireDeclaredLengthWithinLimit(req) {
  const declaredLength = Number(req.headers["content-length"]);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    throw payloadTooLarge(false);
  }
}

// Reads the body up to MAX_BODY_BYTES. Past the limit it stops reading
// (the request is destroyed after the 413 reply is sent).
function readBodyText(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;

    function cleanup() {
      req.off("data", onData);
      req.off("end", onEnd);
      req.off("error", onError);
      req.off("close", onClose);
    }
    function fail(err) {
      cleanup();
      reject(err);
    }
    function onData(chunk) {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        req.pause();
        fail(payloadTooLarge(true));
        return;
      }
      chunks.push(chunk);
    }
    function onEnd() {
      cleanup();
      resolve(Buffer.concat(chunks).toString("utf8"));
    }
    function onError() {
      fail(new ClientAbortError());
    }
    function onClose() {
      if (!req.complete) fail(new ClientAbortError());
    }

    req.on("data", onData);
    req.on("end", onEnd);
    req.on("error", onError);
    req.on("close", onClose);
  });
}

function parseJsonObject(text) {
  if (text.trim() === "") throw badJson();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw badJson();
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw badJson("Request body must be a valid JSON object");
  }
  return parsed;
}

async function readJsonBody(req) {
  requireJsonContentType(req);
  requireDeclaredLengthWithinLimit(req);
  return parseJsonObject(await readBodyText(req));
}

function parseRequestTarget(req) {
  try {
    return new URL(req.url, "http://localhost");
  } catch {
    throw badRequestTarget();
  }
}

function decodePathPart(encoded) {
  try {
    return decodeURIComponent(encoded);
  } catch {
    throw badRequestTarget();
  }
}

function trimTrailingSlashes(pathname) {
  let trimmed = pathname;
  while (trimmed.length > 1 && trimmed.endsWith("/")) trimmed = trimmed.slice(0, -1);
  return trimmed;
}

function sha256(value) {
  return crypto.createHash("sha256").update(value, "utf8").digest();
}

// Constant-time key check: hashing gives both sides the same length.
function createKitchenKeyCheck(kitchenKey) {
  const expectedDigest = sha256(kitchenKey);
  return function hasValidKitchenKey(req) {
    const provided = req.headers["x-kitchen-key"];
    if (typeof provided !== "string") return false;
    return crypto.timingSafeEqual(sha256(provided), expectedDigest);
  };
}

function isServablePath(decodedPath) {
  return (
    decodedPath === "/" ||
    decodedPath.startsWith("/css/") ||
    decodedPath.startsWith("/js/") ||
    /^\/[^/]+\.html$/.test(decodedPath)
  );
}

export function createApp({ menu, store, kitchenKey = "kitchen", publicDir } = {}) {
  const resolvedPublicDir =
    publicDir !== undefined
      ? path.resolve(publicDir)
      : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
  const hasValidKitchenKey = createKitchenKeyCheck(kitchenKey);

  function requireKitchenKey(req) {
    if (!hasValidKitchenKey(req)) {
      throw new HttpError(401, "UNAUTHORIZED", "Missing or invalid kitchen key");
    }
  }

  function resolvePublicFile(decodedPath) {
    const relative = decodedPath === "/" ? "index.html" : "." + decodedPath;
    const resolved = path.resolve(resolvedPublicDir, relative);
    return resolved.startsWith(resolvedPublicDir + path.sep) ? resolved : null;
  }

  async function readPublicFile(file) {
    try {
      const stat = await fs.promises.stat(file);
      return stat.isFile() ? await fs.promises.readFile(file) : null;
    } catch {
      return null;
    }
  }

  async function handleStatic(res, pathname) {
    const decodedPath = decodePathPart(pathname);
    if (!isServablePath(decodedPath)) throw notFound();
    const file = resolvePublicFile(decodedPath);
    const data = file === null ? null : await readPublicFile(file);
    if (data === null) throw notFound();
    const contentType =
      STATIC_CONTENT_TYPES[path.extname(file).toLowerCase()] || "application/octet-stream";
    res.writeHead(200, { "Content-Type": contentType, "Content-Length": data.length });
    res.end(data);
  }

  async function handleQuote(req, res) {
    const body = await readJsonBody(req);
    const mode = validateMode(body.mode);
    sendJson(res, 200, priceOrder(menu, body.items, mode));
  }

  async function handleCreateOrder(req, res) {
    const body = await readJsonBody(req);
    const mode = validateMode(body.mode);
    const customer = validateCustomer(body.customer, mode);
    const payment = validatePayment(body.payment);
    const priced = priceOrder(menu, body.items, mode);
    sendJson(res, 201, await store.create({ customer, mode, payment, priced }));
  }

  function handleListOrders(req, res, url) {
    requireKitchenKey(req);
    const status = url.searchParams.get("status");
    sendJson(res, 200, status === null || status === "" ? store.list() : store.list({ status }));
  }

  async function handleKitchenAction(req, res, encodedId, action) {
    requireKitchenKey(req);
    const id = decodePathPart(encodedId);
    const order = action === "advance" ? await store.advance(id) : await store.cancel(id);
    sendJson(res, 200, order);
  }

  function handleGetOrder(res, encodedId) {
    const order = store.get(decodePathPart(encodedId));
    if (order === null) throw notFound("Order not found");
    sendJson(res, 200, order);
  }

  async function route(req, res) {
    const url = parseRequestTarget(req);
    const pathname = trimTrailingSlashes(url.pathname);
    const { method } = req;

    if (method === "GET") {
      if (pathname === "/api/menu") return sendJson(res, 200, menu);
      if (pathname === "/api/orders") return handleListOrders(req, res, url);
      const orderMatch = pathname.match(/^\/api\/orders\/([^/]+)$/);
      if (orderMatch) return handleGetOrder(res, orderMatch[1]);
      if (!pathname.startsWith("/api/")) return handleStatic(res, pathname);
    }

    if (method === "POST") {
      if (pathname === "/api/quote") return handleQuote(req, res);
      if (pathname === "/api/orders") return handleCreateOrder(req, res);
      const actionMatch = pathname.match(/^\/api\/orders\/([^/]+)\/(advance|cancel)$/);
      if (actionMatch) return handleKitchenAction(req, res, actionMatch[1], actionMatch[2]);
    }

    throw notFound();
  }

  return async function handler(req, res) {
    res.setHeader("X-Content-Type-Options", "nosniff");
    try {
      await route(req, res);
    } catch (err) {
      sendFailure(req, res, err);
    }
  };
}
