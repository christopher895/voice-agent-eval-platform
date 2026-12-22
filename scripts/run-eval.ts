// Run every scenario against one agent version, N trials each, and store traces + evaluations.
//   npm run eval -- --agent baseline --trials 3 [--scenarios a,b] [--label "..."] [--judges judge_v1,transcript_only] [--concurrency 6]
import "dotenv/config";
import { getAgent, SIM_MODEL } from "../src/lib/agents";
import { createRun, getRun, saveEval, saveTrace, setRunStatus } from "../src/lib/db";
import { runDeterministic } from "../src/lib/evaluators/deterministic";
import { runJudge } from "../src/lib/evaluators/judges";
import { runScenario } from "../src/lib/harness";
import { pool } from "../src/lib/pool";
import { SCENARIOS, scenarioSnapshot } from "../src/lib/scenarios";

function arg(name: string, fallback?: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

async function main() {
  const agent = getAgent(arg("agent", "baseline")!);
  const trials = Number(arg("trials", "3"));
  const only = arg("scenarios")?.split(",");
  const judges = (arg("judges", "transcript_only,judge_v1") ?? "").split(",").filter(Boolean);
  const concurrency = Number(arg("concurrency", "6"));
  const scenarios = SCENARIOS.filter((s) => !only || only.includes(s.id));
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "_").slice(0, 15);
  // --append <runId> adds scenarios to an existing run (same agent), so a dataset can grow without
  // re-running what is already stored.
  const append = arg("append");
  const runId = append ?? `run_${stamp}_${agent.id}`;
  const label = arg("label") || `${agent.label}, ${trials} trial${trials === 1 ? "" : "s"}`;

  if (append) {
    const existing = getRun(append);
    if (!existing) throw new Error(`--append: no run ${append}`);
    if (existing.agent_prompt !== agent.systemPrompt) throw new Error(`--append: agent prompt differs from run ${append}; start a new run instead`);
    setRunStatus(runId, "running");
  } else {
    createRun({ id: runId, label, agent_id: agent.id, agent_model: agent.model, agent_prompt: agent.systemPrompt, sim_model: SIM_MODEL, trials });
  }
  console.log(`${runId}: ${scenarios.length} scenarios x ${trials} trials, agent=${agent.id}`);

  const jobs = scenarios.flatMap((s) => Array.from({ length: trials }, (_, i) => ({ s, trial: i + 1 })));
  let done = 0;
  try {
    await pool(jobs, concurrency, async ({ s, trial }) => {
      const trace = await runScenario(s, agent, SIM_MODEL, trial);
      const traceId = `${runId}__${s.id}__t${trial}`;
      saveTrace(runId, traceId, trace, scenarioSnapshot(s));
      if (trace.error) {
        // A harness failure is not an agent failure. Store the trace for debugging but do not score it.
        done += 1;
        console.log(`  [${done}/${jobs.length}] ${s.id} t${trial}: HARNESS ERROR, not scored: ${trace.error}`);
        return;
      }
      const results = runDeterministic(s, trace);
      for (const j of judges) {
        try {
          results.push(await runJudge(j, trace));
        } catch (e) {
          console.error(`  judge ${j} failed on ${traceId}: ${(e as Error).message}`);
        }
      }
      for (const r of results) saveEval(traceId, r);
      done += 1;
      const o = results.find((r) => r.metric === "outcome" && r.evaluator === "state_check")!;
      const e = results.find((r) => r.metric === "escalation")!;
      console.log(`  [${done}/${jobs.length}] ${s.id} t${trial}: outcome=${o.verdict}(${o.category}) escalation=${e.verdict}(${e.category}) end=${trace.endReason}${trace.error ? ` ERROR ${trace.error}` : ""}`);
    });
    setRunStatus(runId, "complete");
  } catch (e) {
    setRunStatus(runId, "failed");
    throw e;
  }
  console.log(`done: ${runId}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
