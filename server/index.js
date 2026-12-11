// PizzaSwarm entry point.
// NOTE: importing this module starts the server (side effect).
// Tests use server/app.js (createApp) directly instead.

import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { loadMenu } from "./pricing.js";
import { createOrderStore } from "./orders.js";
import { createApp } from "./app.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const parsedPort = parseInt(process.env.PORT || "3000", 10);
const PORT = Number.isNaN(parsedPort) ? 3000 : parsedPort;

const dataFile = process.env.DATA_FILE
  ? path.resolve(repoRoot, process.env.DATA_FILE)
  : path.join(repoRoot, "data", "orders.json");

const KITCHEN_KEY = process.env.KITCHEN_KEY || "kitchen";

const menu = loadMenu();
const store = createOrderStore({ file: dataFile });
const handler = createApp({ menu, store, kitchenKey: KITCHEN_KEY });

export const server = http.createServer(handler);
server.listen(PORT, () => console.log(`PizzaSwarm listening on http://localhost:${PORT}`));
