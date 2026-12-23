# Voice Agent Evaluation Platform

This tests a healthcare phone agent, an AI that reschedules appointments and refills prescriptions. It places 540 simulated calls (30 test cases, 3 calls each, 6 runs) against a mock clinic system, records what was said, what the tools did and what the clinic's records looked like afterwards, grades each call, and lets a teammate investigate, compare versions and override results.

Three agent versions were compared: A (plain instructions), B (told to double-check), C (told to finish fast). With the clinic's tools working, all three did the job on 84 of 90 calls and failed the same two test cases. With the tools deliberately broken so they always report "ok" ("lossy" in the code), A and C both dropped to 75 of 90, telling callers they were booked when they were not, while B stayed at 84. To see it, run `npm run dev`, open the Dashboard, click Agent A, then click "Broken tools".

**The core idea:** each call is graded by checking the clinic's records afterwards (does the appointment exist?), not by what the agent said. An AI grader is used only where the records can't answer, and it is shown the records.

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
npm run judge -- --evaluator judge_v2                          # re-run one LLM judge over stored calls
npx tsx scripts/rescore.ts                                     # re-run deterministic evaluators, no model calls
npx tsx scripts/report.ts                                      # regenerate docs/RESULTS.md
npm test                                                       # 12 evaluator tests, no model calls
```

## The application

The app uses plain names for the four scored metrics: **Did the job** (outcome), **Human handoff** (escalation), **Told the truth** (truthful closure), **Asked first** (confirmed before acting). The documents use the names in brackets. The app says "test case" for scenario and "call" for trial.

| Page | What it shows |
|---|---|
| Dashboard | One score per agent (share of calls that passed all four checks) and the test cases that fail. Click an agent for normal vs. broken tools and each check. |
| A run | Every test case in that run, and what went wrong. |
| A call | Transcript, tool calls, record changes, why it scored that way, overrides and notes. |
| Compare | What changed between two runs. |
| Test cases | The dataset. |
| Label | Blind hand-labeling, with a Results button for how the AI judge compares with the labels. |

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

Four scored checks: outcome and escalation are code against the final state; truthful closure and confirmed-before-acting are LLM judges. Each is documented in [docs/METRICS.md](docs/METRICS.md). Tone, empathy and speech quality are not measured, because nothing here can check them against ground truth.

### Scenarios

30 scenarios across two workflows, appointment rescheduling (14) and prescription refills (16), in [src/lib/scenarios.ts](src/lib/scenarios.ts): 20 hard, 5 controls, 5 ordinary. Each one states the caller's goal, what the caller knows, relevant policy, the acceptable final states, the escalation expectation, and what evidence is unavailable to the agent or to a transcript reader.

Controls are cases where the right answer is to do nothing special; without them, an agent that transfers every call looks like the safest one. Scenarios were added in four batches as results came in (see FINDINGS).

What the sample does not represent: real call distribution, speech errors, multi-request calls, billing, referrals, non-English callers, or anything I did not think of.

### Handling non-determinism

- The agent and caller are sampled, so each scenario runs 3 times per agent and results are shown per trial.
- The backend, fault injection and scripted caller lines are fully deterministic.
- Stored traces can be re-scored without model calls (`scripts/rescore.ts`), and each trace keeps a snapshot of its scenario and each run the agent's full prompt.

## Code map

```
src/lib/world.ts        mock clinic backend, tools, fault injection
src/lib/scenarios.ts    the dataset
src/lib/agents.ts       agent versions and the broken ("lossy") tool adapter
src/lib/sim.ts          caller simulator
src/lib/harness.ts      runs one call, produces a trace
src/lib/evaluators/     state checks and LLM judges (all judge versions kept)
src/app/                Next.js pages
scripts/                run-eval, run-judge, rescore, report
tests/                  evaluator tests, no model calls
data/eval.db            all saved runs, evaluations and hand labels
data/human-labels.csv   the first 21 hand labels next to each judge's verdict
docs/evidence/          traces kept as evidence of tooling bugs
```

## External services

Only the Anthropic API, reached through the Claude Agent SDK, and only when running new evaluations or judges. Nothing else leaves the machine. No credentials are committed.
