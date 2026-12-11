# ORCHESTRATOR_README

Written and kept up to date by the orchestrator (Kiro on Laptop 1).
The orchestrator re-reads this file at the start of every cycle to know where the work stands.
Workers do not edit it.

## 1. What this repo is

A test of a multi-laptop AI pipeline. One orchestrator plans and judges. Real worker laptops build.
They talk through one hub (`hackathon-swarm-mcp`, hosted on Laptop 1).
The app task: **not given yet** (the user gives it once all machines have joined).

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
3. The machine's runner (`tools/swarm-runner.mjs`) runs up to N jobs at once.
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

- Laptop 1 (orchestrator + judges): about 100 credits (10% of the monthly budget).
- Worker laptops use their own Kiro credits.

| Item | Credits |
|---|---|
| (ledger starts when the task starts) | 0 |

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

## 7. Subtasks

| ID | Title | Owner | Difficulty | Model | Tries | Score | PR | Status |
|---|---|---|---|---|---|---|---|---|
| (none yet) | | | | | | | | |

## 8. Judge scores

(one block per judging round: 5 judges, score, deductions with reasons and feedback)

## 9. Timeline

- 2026-12-11 17:40 Pipeline v2 set up on Laptop 1. Waiting for machines to join.

## 10. Known pipeline issues (from the earlier PizzaSwarm run)

- The hub is a message board. It cannot make a machine act; the runner fills that gap.
- `github_merge_pr` can report a GitHub timeout although GitHub merged. Retry once to sync the hub.
- A machine that sleeps or leaves the Wi-Fi only shows as STALE after 180 s, with no reason given.
- Long `answer_decision` texts get cut at `;` or `/` in `parsed_answers`. Keep answers short.
