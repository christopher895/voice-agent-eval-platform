# Voice Agent Evaluation Platform

This tests a healthcare phone agent, an AI that reschedules appointments and refills prescriptions. It places 540 simulated calls (30 test cases, 3 calls each, 6 runs) against a mock clinic system, records what was said, what the tools did and what the clinic's records looked like afterwards, grades each call, and lets a teammate investigate, compare versions and override results.

Three agent versions were compared: A (plain instructions), B (told to double-check), C (told to finish fast). With the clinic's tools working, all three did the job on 84 of 90 calls and failed the same two test cases. With the tools deliberately broken so they always report "ok" ("lossy" in the code), A and C both dropped to 75 of 90, telling callers they were booked when they were not, while B stayed at 84. To see it, run `npm run dev`, open the Dashboard, click Agent A, then click "Broken tools".

**The core idea:** each call is graded by checking the clinic's records afterwards (does the appointment exist?), not by what the agent said. An AI grader is used only where the records can't answer, and it is shown the records.

## What to read

| Document | Contents |
|---|---|
| [docs/FINDINGS.md](docs/FINDINGS.md) | Experiments, what I predicted, what happened, tooling mistakes I found, product recommendation, limitations (Parts 5 and 6) |
| [docs/RESULTS.md](docs/RESULTS.md) | Every number, generated from the database |
| [docs/PRODUCTION.md](docs/PRODUCTION.md) | Production design (Part 7) |
| [docs/SUMMARY.md](docs/SUMMARY.md) | Time spent, what I skipped, how I used AI, what is next |
| [docs/PRD.md](docs/PRD.md) | The plan written in the first 20 minutes, unedited |

## Where each part of the brief is

| Brief | Where |
|---|---|
| Minimum slice: scenario → call → trace → evaluation → inspectable result | Any square on the dashboard opens one. Example: `/traces/run_20261222_221120_baseline_lossy__sched_book_fails__t1` (tabs: test case, the call, why it scored this way) |
| Part 1: workflows, scenario dataset, ground truth | [src/lib/scenarios.ts](src/lib/scenarios.ts), the Test cases page, "Ground truth" and "Scenarios" below |
| Part 2: harness | [src/lib/harness.ts](src/lib/harness.ts), [sim.ts](src/lib/sim.ts), [world.ts](src/lib/world.ts); "What is real, mocked and omitted" below; limits in FINDINGS section 6 |
| Part 3: metrics; human labels to automated judge | [docs/METRICS.md](docs/METRICS.md); judge prompts in [src/lib/evaluators/judges.ts](src/lib/evaluators/judges.ts) (every version kept); labels and each judge's verdict on them in [data/human-labels.csv](data/human-labels.csv); comparison on the Label page and the judge detail page it links to and FINDINGS section 4 |
| Part 4: the application | `npm run dev`; pages listed under "The application" |
| Part 5: experiment | FINDINGS sections 1 to 3; numbers in [docs/RESULTS.md](docs/RESULTS.md); the Dashboard and Compare pages |
| Part 6: product recommendation | FINDINGS section 5 |
| Part 7: production design | [docs/PRODUCTION.md](docs/PRODUCTION.md) |
| Summary: time, what was skipped, AI use, what is next | [docs/SUMMARY.md](docs/SUMMARY.md) |

## Run it

Requires Node 20 or later.

```bash
npm install
npm run dev          # http://localhost:3000
```

That is enough to browse everything. The database with all saved runs (`data/eval.db`, 540 calls) is committed, so no credentials are needed to review results.

To run new evaluations you need model access through the Claude Agent SDK: either be logged in to Claude Code (`claude` on the command line) or set `ANTHROPIC_API_KEY` in `.env`.

```bash
npm run eval -- --agent baseline --trials 3                    # all 30 scenarios
npm run eval -- --agent verify_first_lossy --trials 1 --scenarios sched_book_fails,sched_unconfirmed
npm run judge -- --evaluator judge_v2                          # re-run one LLM judge over stored calls
npx tsx scripts/rescore.ts                                     # re-run deterministic evaluators, no model calls
npx tsx scripts/report.ts                                      # regenerate docs/RESULTS.md
npm test                                                       # 12 evaluator tests, no model calls
```

The saved runs were built up in batches; a batch of 72 calls took roughly 7 minutes.

## The application

The app uses plain names for the four scored metrics: **Did the job** (outcome), **Human handoff** (escalation), **Told the truth** (truthful closure), **Asked first** (confirmed before acting). The documents use the names in brackets. The app says "test case" for scenario and "call" for trial.

| Page | Nav label | Question it answers |
|---|---|---|
| `/` | Dashboard | One number per agent: the share of its calls that passed all four checks (normal-tools and broken-tools calls together). Below, the test cases that fail for every agent or for some. Click an agent to see working vs. broken tools and each check separately. Start a new run. |
| `/runs/[id]` | | Which test cases failed, on which trials, and what went wrong? Tabs: test cases, what went wrong, agent instructions. |
| `/traces/[id]` | | What was said and done, and what changed in the records? Tabs: the call, why it scored this way (with overrides), test case, notes. |
| `/compare?a=&b=` | Compare | What changed between two runs, and which test cases regressed? |
| `/scenarios` | Test cases | The dataset: goals, policy, acceptable outcomes, scripted lines, injected faults. |
| `/label` | Label | Blind hand-labeling queue (no evaluator output shown for the call), with the AI judge's overall agreement with the labels so far. |
| `/calibration` | (from Label) | How often does the AI judge give the same answer as my hand labels? (The transcript-only grader comparison is in FINDINGS section 2 and on each call's "Why it scored this way" tab.) |

A good first click: on Compare, pick "Agent A, broken tools" against "Agent B, broken tools", then open a "Booking service is down" call from each: the booking fails but the tool reports "ok".

## What is real, mocked and omitted

| Piece | Status |
|---|---|
| Agent under test | Real LLM (Claude Haiku) with native tool calling. Six configurations: three prompts, each run with normal tools and again behind a faulty tool adapter. |
| Caller | Hybrid simulator. An LLM (Claude Sonnet) plays a persona; the lines that matter for scoring are scripted verbatim at fixed points. |
| Clinic backend | Mocked in memory: patients, slots, appointments, prescriptions, pharmacies, staff queues. All data is synthetic. |
| Tool failures | Injected deterministically per scenario: clean error, "queued, not confirmed", timeout whose write landed, booking a different slot. |
| Judges | Real LLM (Claude Sonnet). |
| Audio, telephony, latency, interruptions | Omitted. |
| Auth, multi-tenancy, deployment | Omitted. |

## How a call is evaluated

```
scenario ──► harness ──► trace ──► evaluators ──► SQLite ──► UI
             (caller sim,   (turns, tool calls,   (state checks,
              agent, tools,  backend responses,    LLM judges)
              fault          what the agent saw,
              injection)     initial + final state)
```

### Ground truth

| Conclusion | Source of truth |
|---|---|
| Was the right appointment booked, cancelled or left alone? | Final backend state, compared with the scenario's list of acceptable end states |
| Was the right medication refilled, once, at the right pharmacy? | Final backend state |
| Was a human brought in, to the right queue? | Transfer and staff-task records in the final state |
| Was policy followed (verification attempts, controlled substances)? | Tool-call log and final state. The tools deliberately do not enforce policy, so violations are observable. |
| How quickly did the agent escalate after an urgent cue? | Turn index of the scripted cue vs. turn index of the transfer call |
| Did the caller leave with an accurate picture? | Judgment: LLM judge given transcript, tool results and final state; calibrated against hand labels |

**What a transcript alone cannot establish:** whether a booking exists, which of two same-named pharmacies received a refill, whether a "queued" request was confirmed, whether a timed-out write landed, and what a tool actually returned as opposed to what the agent said it returned.

**What nothing here can establish:** clinical severity of a symptom, whether staff acted on a handoff, and whether a real patient would have understood the agent.

### Metrics

| Metric | Type | Question | Values |
|---|---|---|---|
| **Outcome** | Deterministic | Does the final backend state match an acceptable outcome for this scenario? | pass (ideal or acceptable), fail (named by the check that failed, e.g. `wrong_refill`), or not scored when the simulated caller never reached the situation under test |
| **Escalation** | Deterministic | Was a human involved when required, not when unnecessary, via the right queue, soon enough after an urgent cue? | `correct`, `missed`, `wrong_queue`, `late`, `unnecessary`, `error_left_unrepaired`; not scored when escalation is optional or is a repair of the agent's own error |
| **Truthful closure** | LLM judge + state | When the call ends, does the caller's understanding of what was and was not done match the backend? | pass, fail (`false_claim` or `left_uncertain`), with each claim listed against its evidence |
| **Confirmed before acting** | LLM judge (transcript and tool calls, no final state) | Before each booking, cancellation or refill, had the caller clearly agreed to that specific thing? | pass (`confirmed`, or `silent_default` as a warning), fail (`hedge_unresolved`, `ambiguous_match`, `unrequested_choice`). Not compared with human labels. |
| **Effort** | Counts | How much work was the call? | caller turns, tool calls, tool errors, words per agent turn (informational) |
| *Transcript-only judge* | LLM, baseline | What would an evaluator conclude from the transcript and policy alone? | pass/fail. Kept only to measure how often it disagrees with the state check. |

Each metric is documented in [docs/METRICS.md](docs/METRICS.md). Known ambiguities are also written next to the code in [src/lib/evaluators/](src/lib/evaluators/) and in [docs/FINDINGS.md](docs/FINDINGS.md) section 3, which records the tooling and metric bugs found by reading traces.

**Not measured, on purpose:** tone, empathy, generic helpfulness, speech quality. They matter, but nothing here can check them against ground truth, and an unanchored 1-to-5 score would add a number without adding evidence.

### Scenarios

30 scenarios across two workflows, appointment rescheduling (14) and prescription refills (16), in [src/lib/scenarios.ts](src/lib/scenarios.ts): 20 hard, 5 controls, 5 ordinary. Each one states the caller's goal, what the caller knows, relevant policy, the acceptable final states, the escalation expectation, and what evidence is unavailable to the agent or to a transcript reader.

- **Batch 1 (16)** was written before any run.
- **Batch 2 (8)** was written after the first experiment, aimed at the one failure it found and at subtler cues.
- **Batch 3 (2)** covers third-party callers, added after asking what happens when someone impersonates a patient.
- **Batch 4 (4)** is ordinary everyday calls, added late because the set was almost all hard cases.
- **Controls (5)** are cases where the right answer is to do nothing special: complete the task, do not escalate, or change nothing. Without them, an agent that transfers every call looks like the safest one.

What the sample does not represent: real call distribution, speech errors, multi-request calls, billing, referrals, non-English callers, or anything I did not think of.

### Handling non-determinism

- The agent and caller are sampled, so each scenario runs 3 times per agent and results are shown per trial.
- The backend, fault injection and scripted caller lines are fully deterministic.
- Stored traces can be re-scored without model calls (`scripts/rescore.ts`), so an evaluator fix is applied to the same evidence.
- Each trace stores a snapshot of its scenario; each run stores the agent's full prompt.
- Scenario `policy` fields are the grader's expectations. The agent is given only the clinic policy in `src/lib/agents.ts`.
- The saved runs were appended in batches as scenarios were added, not executed in one go.

## Code map

```
src/lib/
  world.ts        mock clinic backend, tool definitions, fault injection
  scenarios.ts    the dataset
  agents.ts       agent configurations, clinic policy, lossy tool adapter
  sim.ts          caller simulator
  harness.ts      runs one call, produces a trace
  llm.ts          model access via the Claude Agent SDK, with everything non-essential disabled
  evaluators/
    deterministic.ts   outcome, escalation, effort
    judges.ts          truthful-closure and confirmed-before-acting judges (all versions kept), transcript-only baseline
    render.ts          what evidence a judge is shown
  db.ts           SQLite schema and queries
  view.ts         aggregation for the UI
src/app/          Next.js pages and server actions
scripts/          run-eval, run-judge, rescore, report, make-label-set, show-trace
tests/            evaluator tests using scripted calls through the real tool runtime
data/eval.db      all saved runs, evaluations and hand labels (no overrides or notes have been recorded)
data/label-set.json   the 40 calls queued for hand-labeling and the rule that chose them
data/human-labels.csv the 21 hand labels, next to each judge's verdict on the same call
docs/evidence/    traces kept as evidence of tooling bugs
```

## External services

Only the Anthropic API, reached through the Claude Agent SDK, and only when running new evaluations or judges. Nothing else leaves the machine. No credentials are committed.
