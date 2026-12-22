// (Re)run one LLM judge over stored traces. Used during calibration: add a judge version, run it on the
// same traces, compare against human labels on /calibration.
//   npm run judge -- --evaluator judge_v2 [--run <runId>] [--only-labeled]
import "dotenv/config";
import { allLabels, listAllTraces, saveEval } from "../src/lib/db";
import { runJudge } from "../src/lib/evaluators/judges";
import { pool } from "../src/lib/pool";
import type { Trace } from "../src/lib/types";

function arg(name: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const evaluator = arg("evaluator");
  if (!evaluator) throw new Error("--evaluator is required (judge_v1 | judge_v2 | transcript_only)");
  const run = arg("run");
  const labeled = new Set(allLabels().map((l) => l.trace_id));
  const rows = listAllTraces().filter((t) => (!run || t.run_id === run) && (!process.argv.includes("--only-labeled") || labeled.has(t.id)));
  console.log(`${evaluator} over ${rows.length} traces`);
  let done = 0;
  await pool(rows, 8, async (row) => {
    const trace: Trace = {
      scenarioId: row.scenario_id, trial: row.trial, agentId: "", events: JSON.parse(row.events_json),
      initialWorld: JSON.parse(row.initial_world_json), finalWorld: JSON.parse(row.final_world_json),
      endReason: row.end_reason as Trace["endReason"], usage: JSON.parse(row.usage_json),
    };
    try {
      const r = await runJudge(evaluator, trace);
      saveEval(row.id, r);
      console.log(`  [${++done}/${rows.length}] ${row.id}: ${r.verdict} (${r.category})`);
    } catch (e) {
      console.error(`  failed ${row.id}: ${(e as Error).message}`);
    }
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
