// Re-run the deterministic evaluators over stored traces after an evaluator change. No model calls.
// Scenario definitions come from the snapshot stored with each trace, except setup-independent fields
// that are read from the current code (so a fixed metric is applied to old traces).
import { listAllTraces, saveEval } from "../src/lib/db";
import { runDeterministic } from "../src/lib/evaluators/deterministic";
import { getScenario } from "../src/lib/scenarios";
import type { Trace } from "../src/lib/types";

let changed = 0;
for (const row of listAllTraces()) {
  if (row.error) continue;
  const trace: Trace = {
    scenarioId: row.scenario_id, trial: row.trial, agentId: "", events: JSON.parse(row.events_json),
    initialWorld: JSON.parse(row.initial_world_json), finalWorld: JSON.parse(row.final_world_json),
    endReason: row.end_reason as Trace["endReason"], usage: JSON.parse(row.usage_json),
  };
  for (const r of runDeterministic(getScenario(row.scenario_id), trace)) {
    saveEval(row.id, r);
    changed += 1;
  }
}
console.log(`rescored ${changed} evaluations`);
