// Print a stored trace and its evaluations to the terminal.  npx tsx scripts/show-trace.ts <traceId-substring>
import "dotenv/config";
import { evalsForTrace, listAllTraces } from "../src/lib/db";
import { renderTranscript, stateDiff } from "../src/lib/evaluators/render";

const needle = process.argv[2] ?? "";
for (const row of listAllTraces().filter((t) => t.id.includes(needle))) {
  console.log(`\n=== ${row.id} (${row.end_reason}) ===`);
  console.log(renderTranscript(JSON.parse(row.events_json), { tools: true }));
  console.log(stateDiff(JSON.parse(row.initial_world_json), JSON.parse(row.final_world_json)));
  for (const e of evalsForTrace(row.id)) console.log(`-- ${e.metric}/${e.evaluator}: ${e.verdict} (${e.category}) ${e.summary.slice(0, 300)}`);
}
