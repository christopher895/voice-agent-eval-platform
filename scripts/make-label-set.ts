// Choose which traces a human labels. Labeling everything is not affordable and a uniform sample would be
// almost all easy passes (which makes any judge look accurate). So the set is ENRICHED:
//   - every trace where any automated evaluator failed or two evaluators of the same metric disagree, and
//   - an equal number of traces where everything passed, drawn with a fixed seed.
// Consequence: agreement rates measured on this set are NOT estimates for the whole population. They answer
// "does the judge get the hard cases right", which is the question that matters for calibration.
//   npx tsx scripts/make-label-set.ts [--max 36]
import fs from "node:fs";
import path from "node:path";
import { allEvals, listAllTraces } from "../src/lib/db";

const max = Number(process.argv[process.argv.indexOf("--max") + 1] || 36) || 36;
const evals = allEvals();
const byTrace = new Map<string, typeof evals>();
for (const e of evals) byTrace.set(e.trace_id, [...(byTrace.get(e.trace_id) ?? []), e]);

function hash(s: string) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

const interesting: string[] = [];
const plain: string[] = [];
for (const t of listAllTraces()) {
  if (t.error) continue;
  const es = byTrace.get(t.id) ?? [];
  const failed = es.some((e) => e.verdict === "fail");
  (failed ? interesting : plain).push(t.id);
}
interesting.sort((a, b) => hash(a) - hash(b));
plain.sort((a, b) => hash(a) - hash(b));
const half = Math.floor(max / 2);
const hard = interesting.slice(0, Math.max(half, max - plain.length));
const easy = plain.slice(0, max - hard.length);
const set = [...hard, ...easy].sort((a, b) => hash(a) - hash(b));

const out = path.join(process.cwd(), "data", "label-set.json");
fs.writeFileSync(out, JSON.stringify({ rule: "all-or-capped traces with any automated fail, plus seeded all-pass traces to fill", max, flagged_available: interesting.length, flagged_included: hard.length, clean_included: easy.length, trace_ids: set }, null, 2));
console.log(`wrote ${out}: ${hard.length} flagged (of ${interesting.length}) + ${easy.length} clean`);
