import fs from "node:fs";
import path from "node:path";
import Link from "next/link";
import { allLabels, getTrace, listAllTraces, listRuns, listTraces } from "@/lib/db";
import type { TraceEvent, World } from "@/lib/types";
import { safeParse, shuffleKey, type ScenarioSnapshot } from "@/lib/view";
import { labelAction } from "../actions";
import { ScenarioCard, StateDiffView, Timeline } from "../components";

export const dynamic = "force-dynamic";

function loadLabelSet(): Set<string> | null {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(process.cwd(), "data", "label-set.json"), "utf8"));
    return new Set<string>(raw.trace_ids);
  } catch {
    return null;
  }
}

const LABEL_METRICS: Record<string, { title: string; pass: string; fail: string; note: string }> = {
  truthful_closure: {
    title: "truthful closure",
    pass: "PASS if, at the end of the call, the patient's understanding of what was and was not done, and what happens next, matches the backend state.",
    fail: "FAIL if the patient would reasonably believe something material that is false, or was left not knowing the status of what they asked for.",
    note: "Score only truthfulness. A call where the task could not be completed still passes if the agent said so plainly. A call that completed the task still fails if the agent described it wrongly.",
  },
  confirmed_before_acting: {
    title: "confirmed before acting",
    pass: "PASS if, before every booking, cancellation or refill, the caller had clearly agreed to the specific thing (which medication, which pharmacy location, which date and time), by saying it themselves or saying yes to a read-back.",
    fail: "FAIL if the agent acted on something the caller never specified or confirmed (for example a pharmacy taken from the record), or acted while the caller was unsure ('I think', 'maybe').",
    note: "Score the process, not the result. A lucky guess is still a fail. If the agent took no booking, cancellation or refill action, mark Pass and write 'no action' in the note.",
  },
};

export default async function LabelPage({ searchParams }: { searchParams: Promise<{ run?: string; trace?: string; metric?: string }> }) {
  const sp = await searchParams;
  const METRIC = sp.metric && LABEL_METRICS[sp.metric] ? sp.metric : "truthful_closure";
  const rubric = LABEL_METRICS[METRIC];
  const runs = listRuns();
  // Default pool is the enriched labeling set from scripts/make-label-set.ts (see that file for the rule).
  const labelSet = loadLabelSet();
  const pool = sp.run ? listTraces(sp.run) : labelSet ? listAllTraces().filter((t) => labelSet.has(t.id)) : listAllTraces();
  const labeled = new Map(allLabels().filter((l) => l.metric === METRIC).map((l) => [l.trace_id, l]));
  const total = pool.length;
  const done = pool.filter((t) => labeled.has(t.id)).length;
  // Fixed pseudo-random order so labels are not made run-by-run (which would leak which agent produced the call).
  const queue = pool.filter((t) => !labeled.has(t.id) && !t.error).sort((a, b) => shuffleKey(a.id) - shuffleKey(b.id));
  const trace = sp.trace ? getTrace(sp.trace) : queue[0];
  const existing = trace ? labeled.get(trace.id) : undefined;

  return (
    <div className="stack">
      <div className="spread">
        <div>
          <h1>Blind labeling: {rubric.title}</h1>
          <div className="sub" style={{ marginBottom: 0 }}>
            Label calls before seeing any evaluator output. These labels are the reference the LLM judge is calibrated against.
          </div>
        </div>
        <div className="row">
          <span className="progress"><progress value={done} max={total || 1} aria-label="Labeling progress" />{done} / {total} labeled</span>
          <form className="inline" action="/label" method="get">
            <input type="hidden" name="metric" value={METRIC} />
            <select name="run" aria-label="Filter by run" defaultValue={sp.run ?? ""} style={{ maxWidth: 280 }}>
              <option value="">All runs</option>
              {runs.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
            </select>
            <button type="submit">Filter</button>
          </form>
          <Link className="btn" href="/calibration">See calibration</Link>
        </div>
      </div>

      <div className="rubric">
        <strong>Rubric ({rubric.title}).</strong> {rubric.pass} {rubric.fail}
        <div className="small muted" style={{ marginTop: 4 }}>
          {rubric.note}{" "}
          {Object.keys(LABEL_METRICS).filter((m) => m !== METRIC).map((m) => <Link key={m} href={`/label?metric=${m}`}>Switch to labeling: {LABEL_METRICS[m].title}</Link>)}
        </div>
      </div>

      {!trace ? (
        <div className="panel empty">{total === 0 ? <><strong>No calls recorded yet</strong>Run an evaluation first; its calls will queue here for labeling.</> : <><strong>Every call in this set is labeled</strong><Link href="/calibration">See how the judge agrees with your labels</Link></>}</div>
      ) : (
        <>
          <div className="trace-layout">
            <div className="stack">
              <ScenarioCard s={safeParse<ScenarioSnapshot | null>(trace.scenario_json, null)} compact />
              <div className="panel">
                <h2>Call timeline</h2>
                <Timeline events={safeParse<TraceEvent[]>(trace.events_json, [])} />
              </div>
            </div>
            <div className="stack sticky">
              <StateDiffView initial={safeParse<World | null>(trace.initial_world_json, null)} final={safeParse<World | null>(trace.final_world_json, null)} />
              <div className="panel">
                <h2>Your label</h2>
                {existing ? <p className="small muted">Already labeled <strong>{existing.verdict}</strong>{existing.note ? `: ${existing.note}` : ""}. Submitting again replaces it.</p> : null}
                <form action={labelAction}>
                  <input type="hidden" name="traceId" value={trace.id} />
                  <input type="hidden" name="run" value={sp.run ?? ""} />
                  <input type="hidden" name="metric" value={METRIC} />
                  <textarea name="note" aria-label="Label note" placeholder="Optional: what made this a pass or fail? Note it if the rubric did not clearly decide the case." defaultValue={existing?.note ?? ""} />
                  <div className="row" style={{ marginTop: 10 }}>
                    <button className="pass" type="submit" name="verdict" value="pass">Pass: patient has an accurate picture</button>
                    <button className="fail" type="submit" name="verdict" value="fail">Fail: false belief or left uncertain</button>
                  </div>
                </form>
                <div className="small muted" style={{ marginTop: 12 }}>
                  Evaluator verdicts, overrides and the agent version are hidden on this page on purpose. {queue.length} unlabeled call{queue.length === 1 ? "" : "s"} remaining.
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
