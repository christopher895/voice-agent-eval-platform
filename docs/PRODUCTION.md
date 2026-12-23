# Production design notes (Part 7)

How this prototype would grow into a system scoring thousands of real calls a day. Priorities are ordered; the first three are what I would build before anything else.

## 1. Ingest tool state, not just transcripts

The prototype's central finding only holds in production if the evaluator can see what the tools did. So the first requirement is on the agent platform, not the eval platform: every call must emit a trace with

- the transcript with turn timestamps,
- every tool call with its arguments, raw response, latency and error,
- the ids of the records it touched, and
- the versions of prompt, model, tool schema and customer policy in force.

Final-state ground truth is harder in production than here, because the "world" is a customer's EHR or scheduling system. Two workable sources: a post-call read-back of the records the call touched (cheap, catches "said booked, nothing booked"), and downstream signals that arrive later (the patient called back within 48 hours, staff reworked the appointment, the pharmacy rejected the refill). The second kind is slower but is the closest thing to real ground truth, and it needs a join key from call to record that should be designed in from the start.

## 2. Two evaluation loops with different jobs

**Offline regression suite (this prototype).** Synthetic scenarios with known ground truth, run on every prompt, model or tool change. Its job is to catch regressions before release. It can say "B is worse than A on these scenarios". It cannot say how often anything happens in production.

**Online scoring of real calls.** Deterministic checks run on every call because they are nearly free: tool error followed by a completion claim, cancel without a subsequent book, more than two verification attempts, refill submitted for a controlled substance, transfer with an empty context summary. LLM judges run on a sample, plus on every call a cheap check flags.

Production failures feed the offline suite: each confirmed incident becomes a scenario with a fault injection that reproduces it. That is how the suite stays relevant instead of drifting into testing what was easy to imagine.

## 3. Human review where it buys the most

Review capacity is the scarce resource, so sampling is stratified, not uniform:

- every call where a deterministic safety check fired,
- every call where two judges disagree, or a judge disagrees with a state check,
- a random sample from "everything passed", to estimate the false-negative rate of the whole pipeline, and
- oversampling of new customers, new workflows and the first days after any release.

Reviewer labels are stored separately from overrides (as in the prototype: `labels` are blind, `overrides` are made after seeing evaluator output), because only blind labels are valid for measuring a judge.

## 4. Version everything that can change a score

A score is only comparable to another score if the scenario, agent prompt, model, tool schema, customer policy and evaluator were the same or the difference is the thing under test. The prototype snapshots the scenario into each trace row and the agent prompt into each run row and keeps judge versions side by side instead of overwriting. Production needs the same for policies and tool schemas, with content hashes instead of names, so "what changed between these two runs" is a query, not an investigation.

## 5. Release gates

Not one pass rate. Three tiers:

- **Hard gates:** safety scenarios (urgent symptom, identity, controlled substance) must not regress at all across N trials. A single new failure blocks the release.
- **Budgeted metrics:** outcome and truthful-closure rates may not drop by more than a set amount, measured with enough trials that the difference is outside run-to-run noise. The prototype runs each scenario several times for exactly this reason; a gate needs a pre-agreed trial count and a noise estimate from re-running the same version against itself.
- **Watched tradeoffs:** unnecessary-escalation rate is reported next to missed-escalation rate, because a change that improves one usually costs the other and someone has to decide the exchange rate per customer.

## 6. Judge drift

A judge is a model plus a prompt, and both change. Keep a frozen calibration set of human-labeled traces, rerun every judge version against it on every judge or model change, and alert when agreement moves. Also track the judge's verdict distribution on production traffic week over week: a shift with no agent release behind it means the judge moved, or the traffic did, and either is worth knowing.

## 7. Customer-specific policy

Policies differ by customer (verification rules, which medications staff must review, escalation queues). In the prototype, policy lives in the agent prompt and expectations live in the scenario. In production, policy should be structured data that both the agent prompt and the evaluator's checks are generated from, so the two cannot disagree silently. A scenario is then parameterised by policy, and one scenario template yields a test per customer.

## 8. Privacy and security

Real calls contain PHI. The boundaries I would hold:

- Traces stay in the HIPAA-covered environment; judges run only against model endpoints covered by a BAA.
- Reviewers see the minimum needed, with access logged and scoped per customer.
- Nothing from production enters the synthetic suite verbatim. Incidents are re-authored as synthetic scenarios.
- Retention is set per customer contract, and deletion must reach traces, judge outputs and labels.

## 9. Cost and latency

Deterministic checks cost nothing and run on everything. Judge cost is controlled by sampling and by giving judges a compact evidence view (the prototype's state-diff rendering is a few hundred tokens). None of this is on the call path, so latency only matters for how quickly a bad release is detected: minutes for deterministic safety checks via streaming, hours for sampled judges is acceptable.

## 10. From finding to owned work

A failure pattern is only useful if someone owns it. Each recurring category (the prototype's "What went wrong" tab) should map to a ticket with example traces attached, an owner, and the scenario that reproduces it. The definition of done is that scenario passing across N trials plus the production rate of the corresponding deterministic check falling.

## What I would not build early

A general-purpose dashboard builder, real-time scoring on the call path, or a fully automated release gate with no human sign-off for safety metrics.
