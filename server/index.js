// PizzaSwarm entry point: `node server/index.js` (npm start).
// Env: PORT (default 3000), DATA_FILE (default data/orders.json), KITCHEN_KEY (default "kitchen").
// Tests use server/app.js (createApp) directly; importing this module starts the server.

import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { loadMenu } from "./pricing.js";
import { createOrderStore } from "./orders.js";
import { createApp } from "./app.js";

const REQUEST_TIMEOUT_MS = 30_000;
const HEADERS_TIMEOUT_MS = 10_000;
const KEEP_ALIVE_TIMEOUT_MS = 5_000;
const SHUTDOWN_GRACE_MS = 10_000;

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readConfig(env) {
  const parsedPort = Number.parseInt(env.PORT || "3000", 10);
  return {
    port: Number.isNaN(parsedPort) ? 3000 : parsedPort,
    dataFile: env.DATA_FILE
      ? path.resolve(repoRoot, env.DATA_FILE)
      : path.join(repoRoot, "data", "orders.json"),
    kitchenKey: env.KITCHEN_KEY || "kitchen",
  };
}

function exitWithError(message) {
  console.error(`PizzaSwarm: ${message}`);
  process.exit(1);
}

function loadOrExit(load, what) {
  try {
    return load();
  } catch (err) {
    return exitWithError(`cannot load ${what}: ${err.message}`);
  }
}

// Wraps the store's mutating methods so shutdown can wait for pending writes.
// The store runs them through one queue, so all settled = queue drained.
function trackPendingWrites(store) {
  const pending = new Set();
  function track(promise) {
    pending.add(promise);
    promise.then(
      () => pending.delete(promise),
      () => pending.delete(promise),
    );
    return promise;
  }
  return {
    store: {
      ...store,
      create: (input) => track(store.create(input)),
      advance: (id) => track(store.advance(id)),
      cancel: (id) => track(store.cancel(id)),
    },
    settled: () => Promise.allSettled([...pending]),
  };
}

function describeListenError(err, port) {
  if (err.code === "EADDRINUSE") return `port ${port} is already in use`;
  if (err.code === "EACCES") return `no permission to listen on port ${port}`;
  return `cannot listen on port ${port}: ${err.message}`;
}

function installShutdown(server, writesSettled) {
  let shuttingDown = false;
  function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`PizzaSwarm: ${signal} received, shutting down`);
    server.close(async () => {
      await writesSettled();
      process.exit(0);
    });
    server.closeIdleConnections();
    setTimeout(() => server.closeAllConnections(), SHUTDOWN_GRACE_MS).unref();
  }
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

function start() {
  const config = readConfig(process.env);
  const menu = loadOrExit(() => loadMenu(), "menu");
  const store = loadOrExit(
    () => createOrderStore({ file: config.dataFile }),
    `DATA_FILE ${config.dataFile}`,
  );
  const writes = trackPendingWrites(store);
  const server = http.createServer(
    createApp({ menu, store: writes.store, kitchenKey: config.kitchenKey }),
  );
  server.requestTimeout = REQUEST_TIMEOUT_MS;
  server.headersTimeout = HEADERS_TIMEOUT_MS;
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;

  server.on("error", (err) => exitWithError(describeListenError(err, config.port)));
  server.listen(config.port, () => {
    console.log(`PizzaSwarm listening on http://localhost:${server.address().port}`);
  });
  installShutdown(server, writes.settled);
}

start();
