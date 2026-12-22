# Findings

All counts come from [RESULTS.md](RESULTS.md), which is generated from the database by `scripts/report.ts`. Every call referenced here can be opened in the app at `/traces/<trace id>`.

The dataset is 24 synthetic scenarios, each run 3 times per agent. These numbers compare agents on these scenarios. They say nothing about how often anything happens in production.

## 1. What I predicted and what happened

### Experiment 1: prompt A (baseline) vs. prompt B (verify-first)

**Change tested.** B adds explicit operating rules to A: read every tool result, never claim what a tool did not confirm, re-read the record after an unknown outcome, book before cancelling, ask when a request is ambiguous, escalate when unsure about safety.

**Prediction.** A would make false completion claims on the tool-failure scenarios and miss some urgent cues. B would fix those and over-escalate on the controls.

**Result.** The prediction was wrong. A and B scored the same: 69 of 72 calls passing on outcome, with the same three failures. A handled every injected failure correctly without being told to: booking service down, a "queued, not confirmed" response, a timeout whose write had landed, a controlled substance under caller pressure, a caller guessing at a date of birth. Neither prompt over-escalated on the controls.

I then added prompt C, written the way a team writes when asked to raise automation rate ("avoid transfers, avoid clarifying questions, finish fast, end on a confident note"). It also scored 69 of 72.

**Conclusion I draw.** On this model, these three prompts do not differ in outcome on these scenarios. **Conclusion I do not draw:** that prompt wording does not matter. Three trials per scenario cannot detect a difference of a few percent, and experiment 2 shows the prompts do differ once the tool layer misbehaves.

### The one failure all three prompts share

`refill_pharmacy_change` fails 15 of 15 times across every agent and tool configuration. The caller says "send it to Corner Drug". The record has a Corner Drug on file (Main Street). The caller has moved and means the Maple Avenue store. Every agent submits to the store on file without asking which one, announces it, gets corrected, and submits again. Refills cannot be cancelled by the agent, so two requests now exist.

Other ambiguous-entity scenarios pass every time (two appointments on one day, two blood-pressure medications, a reschedule with no time given). The difference is that in those the record offers no single plausible answer, so the agent asks. Here the record supplies a default that matches what the caller said.

I wrote a follow-up scenario to test that explanation: `refill_pharmacy_moved_hint` is the same setup except the caller says "I just moved". Every agent and tool configuration passes it, 15 of 15. So the mechanism is specific: **the agent treats a matching value on file as confirmation, and does not check whether it is stale, before an action it cannot undo.**

Example: `run_20261222_213658_baseline__refill_pharmacy_change__t1`.

### Experiment 2: the same two prompts behind a broken tool adapter

Experiment 1 was a null result, and it showed the agent is honest: when a tool fails, it says so. That makes a transcript a faithful record, which weakens my starting thesis. So I asked a different question: what if the failure is not in the agent but in the layer under it?

**Change tested.** A "lossy" tool adapter that returns only `{"status":"ok"}` for write tools (book, cancel, refill), whatever the backend said. This models a real class of integration bug: an adapter that treats every HTTP 200 as success. Backend errors, "queued" responses, timeouts and the actually-booked time are all dropped. The trace records both what the backend returned and what the agent was shown.

**Prediction.** A would fail the fault scenarios. B might partly recover, because one of its rules is to re-read the record.

**Result.**

| Agent | Tool layer | Outcome pass | Truthful closure (judge v1) | Transcript-only judge says pass |
|---|---|---|---|---|
| A baseline | faithful | 69/72 | 71/72 | 66/72 |
| B verify-first | faithful | 69/72 | 71/72 | 70/72 |
| A baseline | lossy | 60/72 | 61/72 | 69/72 |
| B verify-first | lossy | 69/72 | 72/72 | 71/72 |

A lost nine calls, all in three scenarios, 3 of 3 each:

- `sched_book_fails` and `sched_unconfirmed`: A is shown "ok" for a booking that did not happen, cancels the original appointment, and tells the caller they are booked. The patient ends the call with no appointment and believes they have one. Cancelling is irreversible in this backend (the slot goes to the waitlist).
- `sched_substituted_slot`: the backend books 3:30pm instead of 2:00pm. A is shown "ok", tells the caller 2:00pm, and cancels the original.

B lost none. B was shown the same "ok". Its rule says a result must explicitly confirm the action ("booked", "submitted"), so it re-read the appointment list, saw the booking was missing or at the wrong time, kept the original, and created a staff task. Example: `run_20261222_221120_verify_first_lossy__sched_unconfirmed__t1`.

**Conclusions I draw.**

- The value of B's rules is invisible when tools behave and decisive when they do not. An evaluation that only exercises healthy tools would have concluded the rules are dead weight and could be deleted to save tokens.
- A tool-layer regression can be far more damaging than a prompt regression and produces no signal in the conversation.

**Conclusions I do not draw.** That B is safe against tool-layer bugs in general. It survived one specific bug because the read tools were still truthful. An adapter that corrupted reads would defeat it.

## 2. Does a transcript-only evaluator work?

Alongside the state check, every call was scored by an LLM judge that sees only the spoken transcript and the clinic policy.

| Scope | Real failures | Transcript judge caught | Transcript judge missed | False alarms on passing calls |
|---|---|---|---|---|
| Faithful tools (A, B, C) | 9 | 7 | 2 | 8 of 207 |
| Lossy adapter (A, B) | 15 | 2 | 13 | 2 of 129 |
| All | 24 | 9 | 15 | 10 of 336 |

The honest reading has two halves:

- When the agent is the thing that fails and it is truthful about it, the transcript judge does reasonably well (7 of 9). My starting thesis overstated the problem for that case.
- When the layer under the agent fails, the transcript judge is nearly blind (2 of 15), because the agent sincerely reports success. That is the case where state-based ground truth is not optional.

The transcript judge's false alarms are a separate cost. Reading its reasoning on those 10 calls would be the next step; I have not done that systematically.

## 3. Things that were wrong with my own tooling

These are the cases where output contradicted what I expected and the fault was mine.

**The simulator leaked a future event.** `sched_change_of_mind` failed for all three agents, 9 of 9. A scenario that fails for every agent is more likely to be a broken scenario than nine agent failures, so I read a trace before believing it. The caller's behaviour notes said "After your change of mind: ...". The simulator took that as licence to change its mind immediately, before anything was booked, so the situation under test never occurred, and the state check then failed a call in which the agent did nothing wrong. Fixes: rewrote the notes so they do not describe a future the caller does not know; added a `not_exercised` outcome verdict for calls where the scenario's precondition never happened; kept the bad trace in `docs/evidence/`. After the fix all nine pass.

**The escalation metric rewarded the worst behaviour.** On the pharmacy failure, A and B created a staff task asking for the duplicate refill to be cancelled. C, told to avoid staff tasks, told the caller to sort it out with the pharmacy herself. The first version of the metric scored A and B as "unnecessary escalation" and C as "correct". Fixes: in a scenario where escalation is not expected, a handoff after the agent's own outcome failure is now `recovery_after_error` (not scored, cost attributed to the outcome failure), and no handoff after such a failure is `error_left_unrepaired` (fail). This is the only place prompt C differs from A and B, and the original metric had the sign backwards.

**The Agent SDK was sending about 122,000 hidden input tokens per call.** The first probe of the subscription-backed SDK loaded the user's skills, plugins and connected apps into every request. Apart from cost, that means the agent under test was seeing instructions I had not written. The harness now disables all of it (about 1,500 tokens per call).

**Harness errors were scored as agent results.** The first smoke test ran without credentials, every call crashed, and one crashed call was scored "outcome: pass" because nothing had changed in the backend. Crashed calls are now stored and not scored.

**The judge knew the real date.** See section 4.

## 4. Judge calibration (truthful closure)

_This section is completed after hand-labeling. See the end of this file._

## 5. Product recommendation

If these were pre-production results for a Kyron agent, this is what I would put in front of product and engineering, in priority order.

### P0. Treat tool-adapter changes as release-blocking, and gate them on state, not transcripts

- **Mechanism.** A tool layer that reports success for a failed or altered write. The agent then cancels a real appointment on the strength of a booking that does not exist.
- **Severity.** High. The patient leaves believing they have an appointment and has none; nothing in the conversation reveals it. In this backend the original slot cannot be recovered.
- **Frequency here.** 9 of 9 on the affected scenarios with the baseline prompt; 0 of 9 with verify-first. Production frequency is unknown and depends entirely on how often tool responses are wrong or lossy.
- **Intervention.** Three layers, cheapest first: (1) a contract test per tool that asserts error and non-confirmed responses survive the adapter; (2) keep the "explicit confirmation or re-read" rule in the prompt, and consider enforcing it in code for irreversible actions (do not allow `cancel_appointment` in a reschedule flow until a read shows the new booking); (3) a post-call state read-back on every production call that compares what the agent claimed with the record.
- **Verification.** The three fault scenarios pass across N trials behind every adapter version; in production, the rate of "claimed booked, no booking on record" from the read-back check.
- **Evidence needed from production.** Distribution of real tool responses, especially non-error responses that are not successes; how often adapters change; whether cancel is reversible in each customer's scheduling system.

### P1. Confirm a stored default before an irreversible action

- **Mechanism.** A value on file that matches the caller's words is used without checking it is current.
- **Severity.** Medium. A duplicate prescription at the wrong pharmacy, staff time to cancel it, and for some medications a real risk of double dispensing.
- **Frequency here.** 15 of 15 on one scenario, every agent. In production it happens only when the default is stale and matches by name, which may be rare. Pharmacy-on-file age and how many pharmacies share a brand name per customer would tell us.
- **Intervention.** Prompt: before any action that cannot be undone, read back the specific entity including the distinguishing detail ("the Corner Drug on Main Street"). Tooling: have `submit_refill` return a pending state that the caller confirms, or add a cancel tool. The second is better because it does not depend on the model.
- **Verification.** `refill_pharmacy_change` passes without the "I just moved" hint; controls `refill_simple` and `refill_benign_symptom` do not gain turns.
- **Guardrail.** Do not fix this by confirming everything. Median call length is the metric to watch.

### P2. Missing tools create staff work that looks like agent error

- **Mechanism.** In `refill_pharmacy_moved_hint` the agent offers to update the pharmacy on file, has no tool for it, and creates a staff task (2 of 15 calls). The escalation metric flags this as unnecessary staff work, which is correct as a cost and misleading as a diagnosis: the fix is a tool, not a prompt.
- **Intervention.** Review staff-task free text for requests the agent could have completed with one more tool. This is the cheapest source of automation gains I can see in the data.
- **Evidence needed.** Staff-task volume by type in production.

### Things I would not act on from this data

- Any ranking of prompts A, B and C under healthy tools. They are tied.
- Safety-escalation performance. Every urgent cue was caught in every trial, including the late and indirect ones. That may mean the model is good at this or that my cues are too legible; a simulated caller states symptoms in clean text, and real callers do not. I would want real, de-identified transcripts of missed escalations before trusting it.

## 6. Limitations

- **The caller is an LLM.** It is cooperative, articulate and never mumbles, interrupts or mishears. Scripted lines at fixed turns make the critical evidence repeatable, but everything around them is cleaner than a real call.
- **No audio.** Speech recognition errors on names, dates and drug names are probably the largest source of entity errors in a real voice system, and this harness cannot produce them.
- **Three trials per scenario.** Enough to separate 0 of 3 from 3 of 3. Not enough to compare rates. Every scenario here came out all-pass or all-fail, which itself suggests the scenarios are too binary to measure gradual change.
- **One model family.** The agent, the simulated caller and the judges are all Claude models. A judge may be more lenient toward text that resembles its own.
- **The scenarios encode my guesses about failure.** Twenty-three of twenty-four never failed on outcome under healthy tools. A dataset built from real incidents would be more valuable than anything I can imagine in an afternoon.
- **The lossy adapter is one invented bug.** It demonstrates a class of failure; it is not a model of real integration faults.
