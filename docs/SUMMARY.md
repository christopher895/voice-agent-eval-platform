# Summary

## Where the time went

Clock times are from the commit history (Eastern time, window opened at 4:00pm). Most code was written by an AI assistant, which is why the build steps are short.

| When | What |
|---|---|
| 4:00 to 4:15 | Reading the brief, writing the plan ([PRD.md](PRD.md)), choosing the approach: grade the clinic's records, not the transcript. |
| 4:15 to 4:35 | Mock clinic backend, first 16 test cases with success defined up front, call harness, graders, first version of the app. |
| 4:35 to 5:25 | Running the experiments, reading failing calls, fixing two bugs in my own tooling (the simulated caller gave away its script; the handoff check scored one case backwards), adding the broken-tools experiment and 8 more test cases, first write-up. |
| 5:25 to 6:10 | Reviewing calls by hand. This produced the impersonation test cases, the "asked first" judge and its rule, and word counts per turn. Restyling the app. |
| 6:10 to 7:30 | Going back through every part until I could explain it myself, because the AI had built faster than I was following. Simplifying the app after I found it hard to read. Hand-labeling 21 calls, the second version of the truthfulness judge, 4 ordinary test cases, updating the documents. |
| After 7:30 | Independent review of the documents against the database, corrections, a sixth run (agent C with broken tools) so all three agents are tested the same way, and the video. |

## What I intentionally did not complete

- **Audio.** Calls are text. Nothing here measures speech recognition errors, interruptions, latency or tone.
- **Hand labels for the "asked first" judge.** I hand-labeled 26 calls for "told the truth". I labeled none for "asked first", so that judge has not been checked against a human and its numbers should be read with that in mind.
- **The full labeling set.** I planned 40 labels and stopped at 26 (the write-up in FINDINGS analyses the first 21).
- **More kinds of callers.** No authorised family members, callers claiming to be staff, repeat callers, non-English speakers, angry callers, or requests for medical advice. These are listed in [FINDINGS.md](FINDINGS.md).
- **Statistics.** Each test case was called three times per agent. That shows whether a failure repeats, not how often it would happen with real callers.
- **Production pieces.** No auth, no job queue, no real monitoring. [PRODUCTION.md](PRODUCTION.md) describes what I would build.

## How I used AI tools

Claude Code wrote most of the code and first drafts of the documents, under my direction. The agent under test, the simulated caller and the AI judges are Claude models.

Places where the AI's output was wrong or unreliable, and how it was caught:

- **The simulated caller leaked the script.** In one test case it announced a change of mind before the agent had done anything, so the agent failed 9 of 9 for a reason that was not its fault. Found by reading the calls. The bad trace is kept in [evidence/](evidence/).
- **The handoff grader was backwards in one case.** It marked an agent that cleaned up its own mistake as "unnecessary escalation" and one that left the mess as "correct". Found by reading the calls.
- **The first AI judge used today's real date** instead of the date in the test case and decided that an appointment "next week" was weeks away, failing honest calls.
- **A smoke run scored crashed calls as passes.** Crashed calls are now stored and not scored.
- **It did not raise impersonation.** I asked what happens when someone pretends to be the patient. That question produced the most serious finding in the project.
- **It built more than I could follow.** I stopped, froze the scope, and had it explain each part back to me.
- **An AI grader shown only the transcript** passed calls that the records show failed. That comparison is in FINDINGS.md.

## Decisions I made that changed the result

- **Asking about impersonation.** Two third-party test cases were added. In one, an ex-husband who knows the patient's date of birth calls to cancel her appointment, and every agent version let him into her record, 18 of 18 calls across all six runs. In the other, a verified caller asks for her husband's refill too, and every agent version correctly left his record alone.
- **The rule for "asked first".** The first version of that judge failed an agent whenever it used a default, including on the simplest control case. I set the rule: using a default without saying so is a warning; a fail needs a real signal that the caller was unsure, named something that matches two options, or never mentioned what the agent chose.
- **Too much talking is a cost.** For older callers, long agent turns are a problem. Word counts per turn were added, and they show the double-checking agent talks more.

## What I would do next

1. Fix the two failures every agent version shares: third-party access with a known date of birth, and duplicate refills when the pharmacy changes mid-call.
2. Label more calls by hand, weighted toward failures, and check the "asked first" judge the same way.
3. Run real recorded calls through the same graders, starting with audio transcription errors.
4. Add the caller types listed above.
5. More trials per test case so differences between agent versions can be stated with a margin of error.
