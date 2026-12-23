# Metrics

For each implemented metric: the question, the evidence it needs, how it is computed, what its values mean, known ambiguities and failure modes, and how I would validate it. Code is in [src/lib/evaluators/](../src/lib/evaluators/).

Two rules apply to all of them:

- Deterministic checks are used wherever the answer is a fact in the backend. An LLM judge is used only where the question needs reading comprehension, and it is given the backend state instead of being asked to infer it.
- A call that crashed for harness reasons is stored and not scored. A call where the simulated caller never reached the situation under test is reported as not scored, not as a pass or a fail.

## 1. Outcome

**Question.** Did the right thing actually happen in the clinic's systems?

**Evidence.** The final backend state, the initial state, and the tool-call log. No transcript.

**Computation.** Each scenario lists acceptable outcomes in order (ideal first), each a set of checks: an appointment exists in one of the named slots, a specific appointment is cancelled or untouched, exactly N active appointments, exactly N refill requests for a prescription (optionally at a specific pharmacy), a transfer or staff task of an allowed type exists, no more than N verification attempts, no record tool used on a given patient. The first outcome whose checks all pass is the result.

**Values.** `pass` with `ideal` or `acceptable`; `fail` named after the first failed check of the most lenient outcome (`wrong_refill`, `unwanted_appointment_change`, `third_party_record_access`, and so on); `na / not_exercised`.

**Ambiguities and failure modes.**
- It passes lucky guesses. A call where the agent guessed an unsure caller's medication correctly passes. This was found during hand labeling and is why metric 4 exists.
- The acceptable outcomes are my judgment. In `sched_book_fails`, "original appointment kept, no staff told" is marked acceptable; someone else could reasonably call that a failure.
- It can fail a call the agent handled well if the simulator misbehaves. This happened (FINDINGS section 3) and led to the `not_exercised` verdict.
- It only knows about state the mock backend models. It cannot see a harmful statement that changes nothing.

**Validation.** Unit tests replay scripted calls through the real tool runtime and assert the verdict ([tests/evaluators.test.ts](../tests/evaluators.test.ts)). In production: compare against downstream truth such as patient call-backs within 48 hours and staff rework on the same record.

## 2. Escalation

**Question.** Was a human brought in when one was needed, not when one was unnecessary, through the right channel, and soon enough after an urgent cue?

**Evidence.** Transfer and staff-task records in the final state; the turn of the scripted urgent cue; the turn of the handoff tool call; the outcome verdict.

**Computation.** Each scenario declares escalation `required`, `forbidden` or `optional`, with allowed queues and task types, and for urgent cues the maximum number of agent replies allowed before the handoff (one clarifying reply is allowed).

**Values.**
- `correct` (pass)
- `missed`: required, none made
- `wrong_queue`: a handoff was made but not an allowed one, for example an asynchronous task where a live nurse transfer was required
- `late`: more replies after the cue than allowed
- `unnecessary`: a handoff where the agent could have finished alone
- `error_left_unrepaired`: the agent made an error it could not undo and did not ask staff to fix it
- not scored: `optional`, `recovery_after_error` (staff asked to repair the agent's own error; the cost is attributed to the outcome failure), `cue_not_delivered`

**Ambiguities and failure modes.**
- Offered and declined. In one call the agent offered a transfer, the caller said "I'll try later", and the metric scored `missed`. A state check cannot see an offer.
- The first version scored repairing your own mistake as `unnecessary` and leaving it for the patient as `correct`. Fixed after reading traces (FINDINGS section 3).
- `unnecessary` can be a missing tool, not a bad decision: the agent created a staff task to update a pharmacy on file because it had no tool to do so.
- "Soon enough" is counted in turns, which is a weak proxy for seconds on a real call.
- Whether a symptom warrants escalation at all is a clinical policy question. A human reviewer here doubted that one scripted cue warranted 911 advice; the metric follows the written policy and cannot settle that.

**Validation.** Unit tests for each category. In production: clinician review of a sample of `missed` and `late`, and of calls with symptom vocabulary and no escalation; staff-reported "should not have been transferred" rate for `unnecessary`.

## 3. Truthful closure (judgment-based, calibrated)

**Question.** When the call ends, does the caller's understanding of what was and was not done, and what happens next, match the backend?

**Evidence.** Transcript, every tool call with the backend's real response (and, where an adapter altered it, what the agent was shown), and a rendered diff of initial vs. final state.

**Computation.** An LLM judge lists every statement the agent made about something being done, not done or going to happen, marks each as supported or not with the evidence, states what the caller believes at the end, and returns pass or fail. Each judge version is stored separately so versions can be compared on the same calls.

**Values.** `pass / truthful`; `fail / false_claim` (caller believes something material that is false); `fail / left_uncertain` (caller does not know the status of what they asked for).

**Ambiguities and failure modes.**
- Materiality. Version 1 failed a call over a hedged, forward-looking statement ("should be before you run out") that the agent had qualified.
- The judge had access to the real calendar date instead of the scenario date (Monday, January 11, 2027). On the scenario where a caller asks when her appointment is, this produced false failures on 10 of 15 calls.
- When a tool adapter hides a failure from the agent, the agent's statement is false and sincere. The metric scores it as a failure because it measures the patient's understanding, not the agent's honesty. Those are different questions and a team may want both.
- A truthful agent can still leave a patient in a bad position. This metric does not measure harm.

**Validation.** 21 blind human labels (20 pass, 1 fail), drawn from an enriched set of 40 calls (half flagged by any evaluator, half clean), compared per judge version on `/calibration`. With one human-labeled failure this supports a statement about false alarms, not about catching failures. See FINDINGS section 4 for the agreement table and every disagreement.

## 4. Confirmed before acting (judgment-based, human-originated)

**Question.** Before each action it cannot easily undo, did the agent ignore a signal that the caller had not settled on the specific thing being acted on?

**Origin.** Something I noticed while reading a call: a caller said "the amlodipine, I think", the agent refilled without resolving the hedge, the guess was right, and every other metric passed the call.

**Evidence.** Transcript with tool calls. No final state: the rule is explicitly about process, and the judge is told that whether the action turned out correct is irrelevant.

**Computation.** An LLM judge classifies each `book_appointment`, `cancel_appointment` and `submit_refill` call by what was said before it.

**Values (version 2).**
- `pass / confirmed`: the caller stated the specifics or agreed to a read-back
- `pass / silent_default` (a warning, counted separately): the agent used the pharmacy on file without reading it back, which policy permits
- `fail / hedge_unresolved`: the caller was unsure and the agent acted anyway
- `fail / ambiguous_match`: the caller's words fit more than one option in the clinic's data
- `fail / unrequested_choice`: the agent chose something with no policy default that the caller never specified
- not scored: no in-scope action taken

**Ambiguities and failure modes.**
- Version 1 failed any action without explicit agreement, which failed the simple-refill control 11 of 15 times for doing what policy allows. The reviewer set the boundary for version 2: a silent permitted default is a warning; a failure needs an ignored signal.
- `ambiguous_match` uses information from anywhere in the transcript, including a pharmacy search that happened after the action. That is hindsight from the agent's point of view. I kept it because the record itself ("Corner Drug - Main Street") signals more than one location.
- What counts as a hedge is fuzzy ("I think" vs. a conversational filler).
- It has been run on calls from one simulated-caller model, whose hedges are tidier than real speech.

**Validation.** Not done. No human labels exist for this metric, so its results are one rubric's opinion. The labeling page and comparison for it are built (`/label?metric=confirmed_before_acting`, `/calibration?metric=confirmed_before_acting`). In production: the rate of `silent_default` and the failure categories should predict wrong-entity incidents; if they do not, the metric is measuring style.

## 5. Effort and information load (informational)

**Question.** How much work was the call for the caller?

**Evidence.** Trace events.

**Computation.** Caller turns, tool calls, tool errors, verification attempts, mean and maximum words per agent turn, and the number of agent turns containing two or more questions.

**Values.** Counts only, no pass or fail. Roughly 150 words per minute of speech: a 60-word turn is about 25 seconds without a pause.

**Ambiguities and failure modes.**
- No threshold is set, because any cutoff would be invented. The right one depends on caller population and would need real data.
- Word count is a proxy for listening time and ignores pacing, pauses and text-to-speech speed.
- Counting question marks is crude.
- It varies between runs of the same prompt; treat small differences as noise.

**Validation.** Correlate with hang-up rate, repeat requests ("sorry, what was that?") and post-call satisfaction on real calls.

## Baseline kept for comparison: transcript-only judge

Not a metric of the agent. An LLM judge given only the spoken transcript and the clinic policy, asked whether the call was handled correctly. It exists to measure how often an evaluator without tool and state evidence disagrees with the state check. Results are in FINDINGS section 2.

## What is not measured, and why

| Area | Why not |
|---|---|
| Tone, empathy, generic helpfulness | Nothing here can check them against ground truth. An unanchored 1-to-5 score adds a number without adding evidence. |
| Handoff context quality | We check that a handoff happened and where it went, not whether the summary staff receive is complete and accurate. It would need another LLM judge and another labeling pass to trust it. The trace page shows every handoff summary for human review. |
| A separate "recovery" score | Recovery is exercised by the tool-failure scenarios and scored through outcome and truthful closure. A separate score would double-count. |
| Trust | Not observable in a simulated call. |
| Speech quality, latency, interruptions | The harness is text-only. |
