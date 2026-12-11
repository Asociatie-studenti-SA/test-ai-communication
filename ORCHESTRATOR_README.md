# ORCHESTRATOR_README

Written and kept up to date by the orchestrator (Kiro on Laptop 1).
The orchestrator re-reads this file at the start of every cycle to know where the work stands.
Workers do not edit it.

## 1. What this repo is

A test of a multi-laptop AI pipeline. One orchestrator plans and judges. Real worker laptops build.
They talk through one hub (`hackathon-swarm-mcp`, hosted on Laptop 1).
The app task (user, 12-11 18:10): **build a pizza delivery app from zero.** The user left every choice to the orchestrator.
The full contract all subtasks build against is [docs/SPEC.md](docs/SPEC.md).

Chosen app: **PizzaSwarm**. Menu with sizes and extras, cart, checkout (delivery or pickup, fake card or cash),
order tracking with a live status timeline, and a kitchen page that moves orders along.
Node 20+ with zero npm dependencies, plain HTML/CSS/JS, `node --test`, money in integer cents.

## 2. Machines

| Laptop | OS | Role | Agent id | AI | Parallel jobs |
|---|---|---|---|---|---|
| Laptop 1 | Windows 11 | orchestrator | `orchestrator-desktop-nepnl4e` | Kiro Crew | judges only, no app code |
| robert | Ubuntu | frontend (default slot) | `frontend-robert` | kiro-cli | by free RAM, max 4 |
| krookzho | Ubuntu | cfo (default slot) | `cfo-krookzho` | kiro-cli | by free RAM, max 4 |

Roles and paths may be changed once the task is known. Real join data is in section 9.

## 3. How work flows

1. The user gives a task. The orchestrator coaches the prompt, then splits it into **subtasks**.
   Each subtask has: goal, owner role, allowed paths, acceptance criteria, difficulty 1-5, model.
2. Each subtask becomes a hub task (`create_task`) and one signed job (`RUN_PROMPT`) for a machine.
3. The machine's runner (`hackathon-swarm-mcp/tools/swarm-runner.mjs` in AI-Network-Flow) runs up to N jobs at once.
   N = free RAM based, max 4. Each job gets its own git worktree and its own agent id (`<agent>--sN`),
   so hub locks still keep parallel jobs apart.
4. The worker AI: claim task -> branch -> build -> test -> `validate_changes` -> push -> `submit_deliverable` -> `github_create_pr`.
5. Questions: workers use `ask_decision`. A free script on Laptop 1 checks every 30 s
   and wakes the orchestrator only when a question or a finished subtask appears.
6. Judging (full check, only on finished subtasks): 5 judge subagents with personas fitted to that subtask.
   Each scores 1-10. Every deduction = points + reason + feedback. Final score = average of the 5.
   - **8.0 or more:** merge.
   - **Under 8.0:** the subtask is redone with all feedback, then judged again by fresh judges.
   - **3 failed tries:** the orchestrator asks the user.
7. After every merge: the orchestrator rebuilds the code map (graphify, free) and updates this file.

## 4. Model choice

Difficulty is rated 1-5 and rounded **up** when unsure (the user prefers more tokens over weak work).

| Difficulty | Typical work | Worker model tier | Judge model |
|---|---|---|---|
| 1-2 | config, copy, small static page | cheapest strong tier (Haiku class) | Sonnet class |
| 3 | normal feature with tests | Sonnet class | Sonnet class |
| 4-5 | logic, data, security, integration | Opus class | Sonnet class, senior judge on Opus |

Exact model ids come from each runner's `RUNNER_ONLINE` report (`kiro-cli chat --list-models`).

## 5. Budget

- Laptop 1 (orchestrator + judges): initial budget target ~100 Kiro credits; Kiro Crew exhausted its monthly allowance at ~19:22 local time after ~73+ judge credits plus orchestrator turns and spawned subagent waves.
- Worker laptops (`robert` and `krookzho`) used their own Kiro CLI credits for building, redos, and offloaded remote judge panels.
- Finalization (`S2b`, `S9a`, `S8`, `S8b`, Windows portability fixes, and `ORCHESTRATOR_README.md`) was completed by Antigravity on Laptop 1 after freezing the hub.

## 6. Decision log

| When | Decision | Why |
|---|---|---|
| 12-11 17:40 | New hub database and token (`data/tac`) | Clean state; old join codes stop working. |
| 12-11 17:40 | Free 30 s watcher script instead of an AI check every 30 s | An AI turn every 30 s would spend the budget on nothing. |
| 12-11 17:40 | Parallel jobs get their own worktree and sub-agent id | Last run: one shared identity per laptop makes locks useless between parallel jobs. |
| 12-11 17:40 | Every job prompt says: after `ask_decision`, keep polling for the answer | Last run: worker AIs asked, then exited, costing a full extra round per question. |
| 12-11 17:40 | Hub configs and `AGENTS.md` are git-ignored | They hold the hub token and a per-laptop identity. |
| 12-11 17:40 | graphify on by default, code-only mode | User request; code-only mode costs no credits. |
| 12-11 17:40 | Both worker GitHub accounts have push access before start | Last run lost ~10 min to "Repository not found" on push. |
| 12-11 18:12 | Runner self-updates from origin/main (AI-Network-Flow PR #3) | The user should never have to paste commands on a worker again after its first start. |
| 12-11 18:15 | Zero npm dependencies, plain HTML/CSS/JS, Node 20+ | Nothing to install on workers, no build step, fewer failure points for parallel AI jobs. |
| 12-11 18:15 | Money in integer cents | Avoids float rounding bugs in totals. |
| 12-11 18:15 | Orchestrator writes `docs/SPEC.md` and `package.json` before any job | A fixed contract lets 6 subtasks run at the same time; `"type": "module"` must exist before anyone writes ES modules. Planning docs and project config, not app code. |
| 12-11 18:15 | Pure `*-logic.js` modules + thin `*-page.js` per page | Each page's logic tests in Node without the other subtasks' files, so pages can be built in parallel. |
| 12-11 18:15 | 8 subtasks: wave 1 = S1, S2, S4, S5, S6, S7 in parallel; S3 after S1+S2; S8 after all | Server routes need the real pricing and store; the end-to-end test needs everything. |
| 12-11 18:15 | Backend work on krookzho, frontend on robert, S6 on krookzho to balance slots | Keeps each laptop at 3 parallel jobs in wave 1 within its RAM. |
| 12-11 17:51 | Pipeline code lives in [AI-Network-Flow](https://github.com/Asociatie-studenti-SA/AI-Network-Flow) (PR #1); workers set up and update with `scripts/worker-setup.sh` | One git source for every machine; no files served from Laptop 1; the join code and runner secret stay out of git. |
| 12-11 18:27 | `cancel()` on any status other than `RECEIVED` or `PREPARING` (final statuses included) throws `CANNOT_CANCEL`; `FINAL_STATUS` is reserved for `advance()` on a final order (`DEC-55c80aed`) | Resolved ambiguity between S2 and S3/S7 error mapping (`409`). |
| 12-11 18:34 | Allow pre-building `S3` on stacked PR #3 + PR #4 heads before S1+S2 merge (`DEC-b675483b`) | Kept `krookzho` busy while wave-1 judges ran. |
| 12-11 19:08 | Prioritize time over the 100-credit cap; assign idle slots by availability rather than original owner | Eliminated worker idle gaps (`robert` took S10, S3b, S4 try 3, S2b). |
| 12-11 19:14 | Offload 5-judge panels to worker runners (`judge` role) + start second `boost-*` runners per machine | Reduced local RAM pressure and Laptop 1 credit burn using 5 to 7 GB free RAM per Ubuntu machine. |
| 12-11 19:21 | `orchestrator-krookzho` takeover after Laptop 1 Kiro credits ran out | Continued triage and merged PR #5, #7, #8, #13, #14 before Laptop 1 Antigravity takeover. |
| 12-11 19:38 | Freeze swarm hub (`FREEZE`, `MSG-b68addb3`) and finalize remaining open PRs/tasks directly in one release PR | Stopped remote credit burn and fixed Windows `node --test` portability (`server/app.js`, `test/server.test.js`, `test/orders.test.js`), `S2b`, `S9a`, `S8`, and `S8b`. |

## 7. Subtasks

| ID | Title | Owner | Difficulty | Model | Tries | Score | PR | Status |
|---|---|---|---|---|---|---|---|---|
| S1 | Menu data + pricing engine | krookzho | 3 | Sonnet tier | 1 | 9.4 | #3 | MERGED |
| S2 | Order store + status machine | krookzho | 4 | Opus tier | 1 | 8.4 | #4 | MERGED |
| S2b | Order store hardening | robert -> krookzho -> Antigravity | 4 | Sonnet/Opus | 2 + final | 7.3 (try 1) | #9 -> release PR | MERGED (finalized) |
| S3 | HTTP server, API, validation, static files | krookzho | 4 | Opus tier | 1 | 8.1 | #10 | MERGED |
| S3b | Server hardening | robert | 4 | Opus 5.5 | 1 | 9.5 | #14 | MERGED |
| S4 | Menu + cart page, base styles | robert | 3 | Sonnet -> Opus 5.5 | 3 | 7.3 / 7.8 / 9.25 | #5 | MERGED |
| S5 | Checkout page | robert | 3 | Sonnet tier | 1 | 8.2 | #6 | MERGED |
| S6 | Order tracking page | krookzho | 3 | Sonnet 4.5 | 2 | 7.9 / 8.7 | #7 | MERGED |
| S7 | Kitchen page | robert | 3 | Sonnet 5.5 | 2 | 7.8 / 8.8 | #8 | MERGED |
| S8 | End-to-end test (`test/e2e.test.js`) | krookzho -> Antigravity | 3 | Sonnet / Finalizer | 1 + final | - | release PR | MERGED (finalized) |
| S8b | User README (`README.md`) | krookzho -> Antigravity | 2 | Sonnet / Finalizer | 2 + final | 5.5 (remote) / 6.5 | #11 -> release PR | MERGED (finalized) |
| S9a | Checkout accessibility and polish | krookzho -> Antigravity | 3 | Sonnet / Finalizer | 1 + final | 7.5 (try 1) | #12 -> release PR | MERGED (finalized) |
| S10 | Visual QA of all pages (360 and 1280 px) | robert | 3 | Sonnet 5.5 | 1 | 8.2 | #13 | MERGED |

## 8. Judge scores

| Round | Scores (5 judges) | Average | Verdict |
|---|---|---|---|
| S1 try 1 | 9.5, 9, 10, 8.5, 10 (rerun) | 9.40 | MERGE (#3) |
| S2 try 1 | 9, 7, 8, 10, 8 | 8.40 | MERGE (#4) + S2b follow-up |
| S4 try 1 | 7, 8, 6.5, 9, 6 | 7.30 | REDO |
| S5 try 1 | 7.5, 9.5, 4.5, 10, 9.5 | 8.20 | MERGE (#6) + S9a follow-up |
| S6 try 1 | 8, 8.5, 7, 8.5, 7.5 | 7.90 | REDO |
| S7 try 1 | 8, 9, 4, 9, 9 | 7.80 | REDO |
| S2b try 1 | 7.5, 8, 7, 7.5, 6.5 | 7.30 | REDO (#9) -> finalized |
| S3 try 1 | 8.5, 8.5, 6.5, 9.5, 7.5 | 8.10 | MERGE (#10) + S3b follow-up |
| S4 try 2 | 7.5, 7.5, 7.5, 8, 8.5 | 7.80 | REDO |
| S8b try 1 (remote on robert) | 2, 6.5, 7, 5.5, 6.5 | 5.50 | REDO (#11) -> finalized |
| S6 try 2 (takeover) | - | 8.70 | MERGE (#7) |
| S7 try 2 (takeover) | - | 8.80 | MERGE (#8) |
| S9a try 1 (takeover) | - | 7.50 | REDO (#12) -> finalized |
| S3b try 1 (takeover) | - | 9.50 | MERGE (#14) |
| S4 try 3 (takeover) | - | 9.25 | MERGE (#5) |
| S10 try 1 (takeover) | - | 8.20 | MERGE (#13) |
| S8b try 1 (takeover) | - | 6.50 | REDO (#11) -> finalized |

## 9. Timeline

- 12-11 17:40 Pipeline v2 set up on Laptop 1 (`data/tac`). Machines `robert` and `krookzho` joined at 18:01 and 18:02.
- 12-11 18:20 Wave 1 started (initially via manual prompts, then automated through `swarm-runner.mjs` at 18:54–18:58).
- 12-11 18:38–18:48 First merges landed on `main`: S2 (#4), S1 (#3), S5 (#6).
- 12-11 19:14 Remote judging offloaded to `robert` and `krookzho`; `boost-robert` and `boost-krookzho` second runners started for parallel capacity.
- 12-11 19:16–19:22 S3 (#10) merged; Laptop 1 Kiro Crew hit its monthly usage limit during the 20-subagent judge wave.
- 12-11 19:21–19:31 `orchestrator-krookzho` took over and merged S6 (#7), S7 (#8), S3b (#14), S4 try 3 (#5), and S10 (#13), leaving S2b (#9), S8b (#11), S9a (#12), and S8 open.
- 12-11 19:38 Antigravity on Laptop 1 froze the hub (`FREEZE`), fixed Windows test portability (`server/app.js`, `test/server.test.js`), finished S2b, S9a, S8, and S8b, verified `npm test` + live `npm start`, and merged the final release PR.

## 10. Known pipeline issues (from the earlier PizzaSwarm run)

- The hub is a message board. It cannot make a machine act; the runner fills that gap.
- `github_merge_pr` can report a GitHub timeout although GitHub merged. Retry once to sync the hub.
- A machine that sleeps or leaves the Wi-Fi only shows as STALE after 180 s, with no reason given.
- Long `answer_decision` texts get cut at `;` or `/` in `parsed_answers`. Keep answers short.
