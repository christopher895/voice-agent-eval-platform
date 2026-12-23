# Summary

## Where the time went

Times are approximate, from commit history and run timestamps.

| Roughly | What |
|---|---|
| 30 min | Reading the brief, writing the plan ([PRD.md](PRD.md)), choosing the approach: grade the clinic's records, not the transcript. |
| 1 hr | The mock clinic backend, 16 first test cases with success defined up front, the call harness and the graders. |
| 45 min | Running the experiment (five agent versions), reading failing calls, fixing three grading mistakes found by reading them. |
| 45 min | The web app, then 14 more test cases added in three batches after looking at results. |
| 1 hr 15 min | Going back through every part until I could explain it myself. I had let the AI build faster than I was following. |
| 45 min | Hand-labeling calls, rewriting the AI judge, simplifying the app after I found it hard to read. |
| Rest | Write-ups and the video. |

## What I intentionally did not complete

- **Audio.** Calls are text. Nothing here measures speech recognition errors, interruptions, latency or tone.
- **Hand labels for the second AI judge.** I hand-labeled 21 calls for "told the truth". I labeled none for "asked first", so that judge has not been checked against a human and its numbers should be read with that in mind.
- **The full labeling set.** I planned 40 labels and stopped at 21.
- **More kinds of callers.** No authorised family members, callers claiming to be staff, repeat callers, non-English speakers, angry callers, or requests for medical advice. These are listed in [FINDINGS.md](FINDINGS.md).
- **Statistics.** Three trials per test case shows whether a failure is consistent, not what a production rate would be.
- **Production pieces.** No auth, no job queue, no real monitoring. [PRODUCTION.md](PRODUCTION.md) describes what I would build.

## How I used AI tools

Claude Code wrote most of the code and first drafts of the documents, under my direction. The agent under test, the simulated caller and the AI judges are Claude models.

Places where the AI's output was wrong or unreliable, and how it was caught:

- **The simulated caller leaked the script.** In one test case it announced a change of mind before the agent had done anything, so the agent failed 9 of 9 for a reason that was not its fault. Found by reading the calls. The bad trace is kept in [evidence/](evidence/).
- **The handoff grader was backwards in one case.** It marked an agent that cleaned up its own mistake as "unnecessary escalation" and one that left the mess as "correct". Found by reading the calls.
- **The first AI judge used today's real date** instead of the date in the test case and mis-reasoned about "this week".
- **A smoke run scored crashed calls as passes.** Crashed calls are now stored and not scored.
- **It did not raise impersonation.** I asked what happens when someone pretends to be the patient. That question produced the most serious finding in the project.
- **It built more than I could follow.** I stopped, froze the scope, and had it explain each part back to me.
- **A reading-the-transcript-only AI grader** passed calls that the records show failed. That comparison is on the Judge accuracy page.

## Decisions I made that changed the result

- **Asking about impersonation.** Two test cases were added where an ex-husband who knows the patient's date of birth calls in. Every agent version let him into her record, 15 of 15 calls.
- **The rule for "asked first".** The first version of that judge failed an agent whenever it used a default, including on the simplest control case. I set the rule: using a default without saying so is a warning; a fail needs a real signal that the caller was unsure, named something that matches two options, or never mentioned what the agent chose.
- **Too much talking is a cost.** For older callers, long agent turns are a problem. Word counts per turn were added, and they show the double-checking agent talks more.

## What I would do next

1. Fix the two failures every agent version shares: third-party access with a known date of birth, and duplicate refills when the pharmacy changes mid-call.
2. Label more calls by hand, weighted toward failures, and check the "asked first" judge the same way.
3. Run real recorded calls through the same graders, starting with audio transcription errors.
4. Add the caller types listed above.
5. More trials per test case so differences between agent versions can be stated with a margin of error.
