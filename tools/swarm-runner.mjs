#!/usr/bin/env node
// swarm-runner v2: runs orchestrator-signed AI jobs on this laptop through the hackathon-swarm hub.
// Start once:  node tools/swarm-runner.mjs --secret <RUNNER_SECRET> [--max-slots 4] [--cli "<command>"]
// - Runs up to N jobs in parallel (N from free RAM, max 4). Each job gets its own git worktree
//   and its own sub-agent id (<agent>--sN), so hub locks still keep parallel jobs apart.
// - Only RUN_PROMPT messages from an orchestrator, HMAC-signed with the secret, are executed.
// Stop: Ctrl+C.
import { spawn, execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const argv = process.argv.slice(2);
const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
const SECRET = opt("--secret");
const REPO = path.resolve(opt("--repo") || process.cwd());
const MAX_SLOTS = Math.max(1, Math.min(6, Number(opt("--max-slots") || 4)));
if (!SECRET) { console.error("Missing --secret <RUNNER_SECRET> (shown on Laptop 1)."); process.exit(1); }

const mcpFile = path.join(REPO, ".mcp.json");
if (!fs.existsSync(mcpFile)) { console.error(`No ${mcpFile}. Run 'npm run join -- --repo ${REPO}' in hackathon-swarm-mcp first.`); process.exit(1); }
const entry = JSON.parse(fs.readFileSync(mcpFile, "utf8")).mcpServers["hackathon-swarm"];
const { SWARM_URL, SWARM_TOKEN, AGENT_ID, LAPTOP_ID, AGENT_ROLE, ALLOWED_PATHS } = entry.env;
const sdkRoot = path.join(path.dirname(entry.args[0]), "..", "node_modules", "@modelcontextprotocol", "sdk", "dist", "esm");
const { Client } = await import(pathToFileURL(path.join(sdkRoot, "client", "index.js")).href);
const { StreamableHTTPClientTransport } = await import(pathToFileURL(path.join(sdkRoot, "client", "streamableHttp.js")).href);

const shellQuote = (s) => `"${String(s).replace(/"/g, '\\"')}"`;
function which(cmd) { try { return execFileSync(process.platform === "win32" ? "where" : "which", [cmd], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split(/\r?\n/)[0].trim(); } catch { return ""; } }
function tryRun(cmd, args, timeout = 20000) { try { return execFileSync(cmd, args, { encoding: "utf8", timeout, stdio: ["ignore", "pipe", "pipe"] }); } catch (e) { return String(e.stdout || "") + String(e.stderr || ""); } }

function detectCli() {
  const custom = opt("--cli");
  if (custom) return { name: "custom", modelFlag: false, models: [], build: (p) => ({ line: `${custom} ${shellQuote(p)}` }) };
  const kiro = which("kiro-cli");
  if (kiro) {
    const help = tryRun(kiro, ["chat", "--help"]);
    const modelFlag = /--model\b/.test(help);
    let models = [];
    const raw = tryRun(kiro, ["chat", "--list-models", "--format", "json"]);
    try { const j = JSON.parse(raw.slice(raw.indexOf("["))); models = j.map((m) => m.model_id || m.id || m.name || String(m)).filter(Boolean); }
    catch { models = (raw.match(/[a-z0-9][a-z0-9.\-]*(claude|gpt|sonnet|haiku|opus|qwen|deepseek|glm|kimi|minimax|auto)[a-z0-9.\-]*/gi) || []).slice(0, 30); }
    return { name: "kiro-cli", modelFlag, models, build: (p, model) => ({ cmd: kiro, args: ["chat", "--no-interactive", "--trust-all-tools", ...(model && modelFlag ? ["--model", model] : []), p] }) };
  }
  const table = [
    ["claude", (p, m) => ["-p", "--dangerously-skip-permissions", ...(m ? ["--model", m] : []), p]],
    ["cursor-agent", (p, m) => ["-p", "--force", ...(m ? ["--model", m] : []), p]],
    ["gemini", (p, m) => ["-y", ...(m ? ["-m", m] : []), "-p", p]]
  ];
  for (const [name, args] of table) { const full = which(name); if (full) return { name, modelFlag: true, models: [], build: (p, m) => ({ cmd: full, args: args(p, m), shell: /\.(cmd|bat)$/i.test(full) }) }; }
  return null;
}
const cli = detectCli();

const STATE = path.join(REPO, ".swarm-runner-state.json");
const handled = new Set(fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : []);
const save = () => fs.writeFileSync(STATE, JSON.stringify([...handled]));
const WT_ROOT = path.join(path.dirname(REPO), `wt-${path.basename(REPO)}`);
fs.mkdirSync(WT_ROOT, { recursive: true });

const headers = { Authorization: `Bearer ${SWARM_TOKEN}`, "X-Agent-Id": AGENT_ID, "X-Laptop-Id": LAPTOP_ID, "X-Agent-Role": AGENT_ROLE, "X-Allowed-Paths": ALLOWED_PATHS };
async function withClient(fn) {
  const c = new Client({ name: "swarm-runner", version: "2" });
  await c.connect(new StreamableHTTPClientTransport(new URL(SWARM_URL), { requestInit: { headers } }));
  const call = async (name, args) => { const r = await c.callTool({ name, arguments: args }); return JSON.parse(r.content[0].text); };
  try { return await fn(call); } finally { await c.close().catch(() => {}); }
}
const call1 = (name, args) => withClient((call) => call(name, args));
const freeMb = () => Math.round(os.freemem() / 1048576);
const allowedSlots = () => Math.max(1, Math.min(MAX_SLOTS, Math.floor((freeMb() - 1500) / 900)));
const subId = (n) => `${AGENT_ID}--s${n}`;

const running = new Map(); // slot -> { jobId, t0 }
const git = (args, cwd = REPO) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120000 }).trim();

function prepareWorktree(jobId, sid, role, paths) {
  const wt = path.join(WT_ROOT, jobId);
  try { git(["fetch", "-q", "origin", "--prune"]); } catch (e) { console.log("[runner] fetch failed:", String(e.message).slice(0, 120)); }
  git(["worktree", "add", "--detach", wt, "origin/main"]);
  for (const rel of [".mcp.json", path.join(".kiro", "settings", "mcp.json")]) {
    const src = path.join(REPO, rel);
    if (!fs.existsSync(src)) continue;
    const j = JSON.parse(fs.readFileSync(src, "utf8"));
    const s = j.mcpServers && j.mcpServers["hackathon-swarm"];
    if (s && s.env) Object.assign(s.env, { AGENT_ID: sid, AGENT_ROLE: role, ALLOWED_PATHS: JSON.stringify(paths) });
    if (s && s.headers) Object.assign(s.headers, { "X-Agent-Id": sid, "X-Agent-Role": role, "X-Allowed-Paths": JSON.stringify(paths) });
    fs.mkdirSync(path.dirname(path.join(wt, rel)), { recursive: true });
    fs.writeFileSync(path.join(wt, rel), JSON.stringify(j, null, 2));
  }
  return wt;
}

function runCli(prompt, model, cwd) {
  const p = process.platform === "win32" ? prompt.replace(/\s*\r?\n\s*/g, " ") : prompt;
  return new Promise((resolve) => {
    const { cmd, args, shell, line } = cli.build(p, model);
    const t0 = Date.now();
    const opts = { cwd, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] };
    const child = line ? spawn(line, { ...opts, shell: true })
      : shell ? spawn([shellQuote(cmd), ...args.map(shellQuote)].join(" "), { ...opts, shell: true })
      : spawn(cmd, args, opts);
    let out = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    const kill = setTimeout(() => child.kill(), 60 * 60 * 1000);
    child.on("close", (code) => { clearTimeout(kill); resolve({ code, secs: Math.round((Date.now() - t0) / 1000), out }); });
    child.on("error", (e) => { clearTimeout(kill); resolve({ code: -1, secs: 0, out: String(e) }); });
  });
}

async function runJob(m, job, jobId, slot) {
  const sid = subId(slot);
  const role = job.role || AGENT_ROLE;
  const paths = Array.isArray(job.paths) && job.paths.length ? job.paths : JSON.parse(ALLOWED_PATHS);
  running.set(slot, { jobId, t0: Date.now() });
  let wt = "";
  try {
    await call1("register_agent", { agent_id: sid, laptop_id: LAPTOP_ID, role, allowed_paths: paths, capabilities: [cli.name, "runner-slot"] });
    wt = prepareWorktree(jobId, sid, role, paths);
    await call1("send_message", { from_agent_id: sid, to: m.from_agent_id, priority: "INFO", subject: `RUN_STARTED ${jobId}`, body: `slot=${slot} agent=${sid} role=${role} paths=${JSON.stringify(paths)} model=${job.model || "default"} worktree=${wt} free_ram_mb=${freeMb()}` });
    console.log(`[runner] RUN ${jobId} slot ${slot} as ${sid} model=${job.model || "default"}`);
    const prompt = `${job.prompt}\n\nRUNNER CONTEXT: your agent_id is "${sid}" (laptop ${LAPTOP_ID}, role ${role}, allowed_paths ${JSON.stringify(paths)}). You are inside your own git worktree at ${wt} (detached at origin/main). Create or check out your branch here. Other jobs run in parallel on this laptop in other worktrees: never touch files outside this worktree.`;
    const res = await runCli(prompt, job.model, wt);
    await call1("send_message", { from_agent_id: sid, to: m.from_agent_id, priority: "ACTION_REQUIRED", subject: `RUN_RESULT ${jobId} exit=${res.code} ${res.secs}s agent=${sid}`, body: res.out.slice(-3000) || "(no output)" });
    console.log(`[runner] DONE ${jobId} exit=${res.code} ${res.secs}s`);
  } catch (e) {
    await call1("send_message", { from_agent_id: sid, to: m.from_agent_id, priority: "ACTION_REQUIRED", subject: `RUN_RESULT ${jobId} exit=-1 RUNNER_ERROR agent=${sid}`, body: String(e.message || e).slice(0, 2000) }).catch(() => {});
  } finally {
    if (wt) { try { git(["worktree", "remove", "--force", wt]); } catch {} }
    running.delete(slot);
  }
}

let ticking = false;
let lastHb = 0;
async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    await withClient(async (call) => {
      if (Date.now() - lastHb > 30000) {
        lastHb = Date.now();
        await call("heartbeat", { agent_id: AGENT_ID, status: running.size ? "BUSY" : "ONLINE", free_ram_mb: freeMb(), active_subagents: running.size });
        for (let n = 1; n <= MAX_SLOTS; n++) {
          if (running.has(n) || handled.has(`seen-${subId(n)}`)) {
            await call("heartbeat", { agent_id: subId(n), status: running.has(n) ? "BUSY" : "IDLE", free_ram_mb: freeMb() }).catch(() => {});
          }
        }
      }
      const inbox = await call("get_inbox", { agent_id: AGENT_ID, unread_only: false, mark_read: false });
      const jobs = inbox.messages.filter((m) => m.subject.startsWith("RUN_PROMPT ") && !handled.has(m.message_id)).sort((a, b) => a.created_at - b.created_at);
      for (const m of jobs) {
        const free = [...Array(allowedSlots()).keys()].map((i) => i + 1).find((n) => !running.has(n));
        if (!free) break; // stay queued until a slot frees up
        handled.add(m.message_id); save();
        const jobId = m.subject.slice("RUN_PROMPT ".length).trim();
        let job;
        try { job = JSON.parse(m.body); } catch { continue; }
        const expected = crypto.createHmac("sha256", SECRET).update(`${jobId}\n${AGENT_ID}\n${job.model || ""}\n${job.role || ""}\n${JSON.stringify(job.paths || null)}\n${job.prompt}`).digest("hex");
        const okSig = typeof job.sig === "string" && job.sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(job.sig), Buffer.from(expected));
        if (!m.from_agent_id.startsWith("orchestrator") || !okSig) { console.log(`[runner] REJECTED ${jobId} (bad sender or signature)`); continue; }
        if (!cli) { await call("send_message", { from_agent_id: AGENT_ID, to: m.from_agent_id, priority: "ACTION_REQUIRED", subject: `RUN_RESULT ${jobId} NO_CLI`, body: "No headless AI CLI found (kiro-cli, claude, cursor-agent, gemini)." }); continue; }
        handled.add(`seen-${subId(free)}`); save();
        void runJob(m, job, jobId, free);
      }
    });
  } catch (e) {
    console.log(`[runner] hub error: ${e.message}`);
  }
  ticking = false;
}

try { for (const d of fs.readdirSync(WT_ROOT)) { try { git(["worktree", "remove", "--force", path.join(WT_ROOT, d)]); } catch {} } git(["worktree", "prune"]); } catch {}
console.log(`[runner] ${AGENT_ID} on ${LAPTOP_ID} | hub ${SWARM_URL} | repo ${REPO} | cli ${cli ? cli.name : "NONE FOUND"} | slots now ${allowedSlots()}/${MAX_SLOTS}`);
await call1("send_message", {
  from_agent_id: AGENT_ID, to: "orchestrator", priority: "INFO", subject: "RUNNER_ONLINE",
  body: JSON.stringify({ cli: cli ? cli.name : "none", model_flag: cli ? cli.modelFlag : false, models: cli ? cli.models.slice(0, 40) : [], free_ram_mb: freeMb(), cpus: os.cpus().length, slots_now: allowedSlots(), max_slots: MAX_SLOTS, repo: REPO, os: `${os.platform()} ${os.release()}`, node: process.version })
}).catch((e) => console.log("[runner] cannot reach hub:", e.message));
setInterval(tick, 10000);
tick();
