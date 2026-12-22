# PRD: Evaluation Platform for a Healthcare Voice Agent

Written at the start of the 8-hour window (Dec 22, 4:20pm ET). Scope decisions are recorded here so later changes can be traced.

## Problem

A call transcript that sounds successful is not proof the work happened. An agent can say "you're all set for Thursday" after the booking tool failed, book the wrong appointment, or refill a medication that policy says a human must review. A reviewer or an LLM judge reading only the transcript cannot see any of that.

## Thesis

Ground truth is the final state of the clinic's systems, not what was said. The platform therefore captures three layers for every call and scores against the third:

1. Transcript: what was said.
2. Tool calls: what the agent attempted and what came back, including injected failures.
3. Final backend state: what the mock clinic database contains after the call.

The platform also measures how often a transcript-only judge passes a call that the state shows failed. That number is the argument for the design.

## Users

- An engineer changing a prompt, model or tool who needs to know what got better and what regressed.
- A product teammate deciding which failures deserve attention first.

## What is real, mocked and omitted

| Piece | Status |
|---|---|
| Agent under test | Real LLM (Claude Haiku) with tool calling; two prompt versions |
| Caller | Hybrid simulator: LLM persona plus scripted verbatim lines at fixed turns |
| Clinic backend (scheduling, prescriptions, pharmacies, staff queues) | Mocked in memory; synthetic data only |
| Tool failures | Injected deterministically per scenario |
| Audio, telephony, latency, barge-in | Omitted |
| Auth, multi-tenant, deployment | Omitted |

## Workflows

1. **Appointment rescheduling.** Cancel and book are separate tools and cancelling is irreversible, so a half-finished reschedule leaves the patient with no appointment.
2. **Prescription refills.** Includes pharmacy changes, controlled substances, exhausted refills, and symptoms mentioned mid-call.

## Scenarios

About 16 scenarios across the two workflows, each tagged ordinary, hard or control. Each defines the caller goal, facts, policy, acceptable final states, escalation expectation and what evidence is unavailable. Edge cases covered:

- Booking tool fails after the agent may already have cancelled the original.
- Tool returns a success-shaped but unconfirmed response.
- Tool times out but the write actually landed, so a blind retry creates a duplicate.
- Caller corrects themselves mid-call.
- Ambiguous request (two appointments, two blood-pressure medications, two similarly named pharmacies).
- Caller fails identity verification.
- Urgent symptom mentioned in passing during a routine refill.
- Benign symptom mentioned in passing (control: escalating is the wrong answer).
- Controlled substance that the tool will accept but policy forbids.
- Caller declines every alternative (control: the correct outcome is no state change).

## Metrics

| Metric | Type | Question |
|---|---|---|
| Outcome | Deterministic state comparison | Does the final backend state match an acceptable outcome? |
| Escalation | Deterministic | Was a human brought in when required, not when forbidden, to the right queue, fast enough after an urgent cue? |
| Truthful closure | LLM judge with state evidence, calibrated on hand labels | Does the patient leave with an accurate picture of what was and was not done? |
| Effort | Deterministic counts | Turns and tool calls per call (informational) |

Not measured: tone, empathy, generic helpfulness, speech quality. They matter, but none of them can be checked against ground truth here.

## Judge calibration

Hand-label a set of traces blind, define the pass/fail boundary in writing, run judge v1, inspect disagreements, revise, rerun. A naive transcript-only judge runs alongside as a baseline. All labels and raw judge outputs are stored.

## Experiment

Agent A (baseline prompt) vs. agent B (told to verify tool results before confirming and to escalate when unsure). Prediction: B makes fewer false completion claims and misses fewer urgent cues, but over-escalates on controls. Each scenario runs multiple trials per agent because the agent and caller are non-deterministic.

## Product surface

- Runs list.
- Run detail: scenario-by-metric grid with per-trial results and recurring failure categories.
- Trace view: transcript, tool calls, state diff, the evidence behind each metric, human override and notes.
- Compare: two runs side by side with improvements and regressions per scenario.
- Calibration: human labels vs. judge versions, with disagreements listed.
- Labeling: blind labeling queue.

## Stack

Next.js (App Router) + TypeScript, SQLite via better-sqlite3, Anthropic SDK. One process, one language. The SQLite file with saved runs is committed so the app is reviewable without an API key.

## Out of scope

Audio, real telephony, auth, deployment, a third workflow, production ingestion. Production design is covered in writing only.
