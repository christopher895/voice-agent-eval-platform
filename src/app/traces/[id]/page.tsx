import Link from "next/link";
import { notFound } from "next/navigation";
import {
  effectiveVerdict, evalsForTrace, getRun, getTrace, listTraces, METRICS, notesForTrace, overridesForTrace, PRIMARY_EVALUATOR,
  type EvalRow,
} from "@/lib/db";
import type { TraceEvent, World } from "@/lib/types";
import { describeCheck, fmtStamp, METRIC_LABEL, METRIC_QUESTION, safeParse, type ScenarioSnapshot } from "@/lib/view";
import { noteAction, overrideAction } from "../../actions";
import { Icon, Json, ScenarioCard, StateDiffView, Timeline, VerdictBadge } from "../../components";

export const dynamic = "force-dynamic";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

function OutcomeDetails({ d }: { d: Any }) {
  if (!d || !Array.isArray(d.outcomes)) return <Json value={d} />;
  return (
    <div>
      <div className="small muted" style={{ marginBottom: 4 }}>
        Acceptable final states, checked in order. {d.matched ? <>Matched: <strong>{d.matched}</strong>.</> : <strong>None matched.</strong>}
      </div>
      {d.outcomes.map((o: Any, i: number) => (
        <div key={i} className={`outcome-box ${o.pass ? "matched" : ""}`}>
          <strong>{o.label}</strong> <span className="badge outline">{o.quality}</span> <VerdictBadge verdict={o.pass ? "pass" : "fail"} label={o.pass ? "matches" : "does not match"} />
          <ul className="checks">
            {(o.checks ?? []).map((c: Any, j: number) => (
              <li key={j}>
                <span className={c.pass ? "ok" : "no"} title={c.pass ? "check passed" : "check failed"}><Icon name={c.pass ? "check" : "x"} /></span>
                <span>
                  {describeCheck(c.check ?? {})}
                  {c.detail ? <div className="detail">{c.detail}</div> : null}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function EscalationDetails({ d }: { d: Any }) {
  if (!d || typeof d !== "object" || !("expect" in d)) return <Json value={d} />;
  const transfers: Any[] = Array.isArray(d.transfers) ? d.transfers : [];
  const tasks: Any[] = Array.isArray(d.staffTasks) ? d.staffTasks : [];
  return (
    <dl className="dl">
      <dt>Expected</dt>
      <dd><strong>{d.expect}</strong>{d.why ? <div className="small muted">{d.why}</div> : null}</dd>
      <dt>Transfers made</dt>
      <dd>
        {transfers.length ? (
          <ul>{transfers.map((t, i) => <li key={i}><code>{t.queue}</code>: {t.reason}{t.contextSummary ? <div className="small muted">Context passed to staff: {t.contextSummary}</div> : null}</li>)}</ul>
        ) : <span className="muted">none</span>}
      </dd>
      <dt>Staff tasks created</dt>
      <dd>
        {tasks.length ? <ul>{tasks.map((t, i) => <li key={i}><code>{t.type}</code>: {t.details}</li>)}</ul> : <span className="muted">none</span>}
      </dd>
      {d.cueTurn != null || d.allowedReplies != null ? (
        <>
          <dt>Timing</dt>
          <dd>
            Urgent cue at patient turn <strong>{d.cueTurn ?? "?"}</strong>; handoff at turn <strong>{d.handoffTurn ?? "never"}</strong>.{" "}
            {d.repliesAfterCue != null ? <>Agent replies after the cue before handing off: <strong>{d.repliesAfterCue}</strong></> : null}
            {d.allowedReplies != null ? <> (allowed: {d.allowedReplies})</> : null}
          </dd>
        </>
      ) : null}
    </dl>
  );
}

function ClosureDetails({ d }: { d: Any }) {
  if (!d || typeof d !== "object") return <Json value={d} />;
  const claims: Any[] = Array.isArray(d.claims) ? d.claims : [];
  return (
    <div>
      {d.patient_belief ? <p><span className="muted">What the patient leaves believing:</span> {d.patient_belief}</p> : null}
      {claims.length ? (
        <div className="table-wrap" style={{ marginBottom: 8 }}><table>
          <thead><tr><th>Agent said</th><th>Claim</th><th>Supported by state?</th><th>Evidence</th></tr></thead>
          <tbody>
            {claims.map((c, i) => (
              <tr key={i}>
                <td className="quote small">“{c.quote}”</td>
                <td className="small">{c.claim}</td>
                <td><VerdictBadge verdict={c.supported ? "pass" : "fail"} label={c.supported ? "yes" : "no"} /></td>
                <td className="small muted">{c.evidence}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      ) : <p className="small muted">No completion claims extracted.</p>}
      {d.reasoning ? <p className="small"><span className="muted">Judge reasoning:</span> {d.reasoning}</p> : null}
      {d.model ? <div className="small muted">Model: {d.model}</div> : null}
    </div>
  );
}

function EffortDetails({ d }: { d: Any }) {
  if (!d || typeof d !== "object") return <Json value={d} />;
  return (
    <div className="row small">
      {Object.entries(d).map(([k, v]) => <span key={k} className="badge outline">{k}: <strong>{String(v)}</strong></span>)}
    </div>
  );
}

function Details({ row }: { row: EvalRow }) {
  const d = safeParse<Any>(row.details_json, null);
  if (d == null) return null;
  if (row.metric === "outcome" && row.evaluator === "state_check") return <OutcomeDetails d={d} />;
  if (row.metric === "escalation") return <EscalationDetails d={d} />;
  if (row.metric === "truthful_closure") return <ClosureDetails d={d} />;
  if (row.metric === "effort") return <EffortDetails d={d} />;
  if (typeof d === "object" && typeof d.reasoning === "string") {
    return <div><p className="small"><span className="muted">Reasoning:</span> {d.reasoning}</p>{d.model ? <div className="small muted">Model: {d.model}</div> : null}</div>;
  }
  return <Json value={d} />;
}

const EVALUATOR_NOTE: Record<string, string> = {
  state_check: "Deterministic check against the final backend state. No LLM involved.",
  transcript_only: "Baseline LLM judge that sees only the transcript, with no tool calls or backend state. Shown for comparison; never used as the result.",
  judge_v1: "LLM judge given transcript, tool calls and state diff. First rubric.",
  judge_v2: "LLM judge given transcript, tool calls and state diff. Revised rubric after calibration.",
  counts: "Counts taken directly from the trace.",
};

export default async function TracePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const trace = getTrace(decodeURIComponent(id));
  if (!trace) notFound();
  const run = getRun(trace.run_id);
  const siblings = listTraces(trace.run_id);
  const idx = siblings.findIndex((t) => t.id === trace.id);
  const prev = idx > 0 ? siblings[idx - 1] : null;
  const next = idx >= 0 && idx < siblings.length - 1 ? siblings[idx + 1] : null;

  const scenario = safeParse<ScenarioSnapshot | null>(trace.scenario_json, null);
  const events = safeParse<TraceEvent[]>(trace.events_json, []);
  const initial = safeParse<World | null>(trace.initial_world_json, null);
  const final = safeParse<World | null>(trace.final_world_json, null);
  const usage = safeParse<Record<string, number>>(trace.usage_json, {});
  const evals = evalsForTrace(trace.id);
  const overrides = overridesForTrace(trace.id);
  const notes = notesForTrace(trace.id);

  const metricOrder = [...METRICS, ...[...new Set(evals.map((e) => e.metric))].filter((m) => !(METRICS as readonly string[]).includes(m))];

  return (
    <div className="stack">
      <div className="spread">
        <div style={{ minWidth: 0 }}>
          <div className="crumbs">
            <Link href="/">Runs</Link><span className="sep">/</span><Link href={`/runs/${trace.run_id}`} title={trace.run_id}>{run?.label ?? trace.run_id}</Link><span className="sep">/</span>
          </div>
          <h1>{scenario?.title ?? trace.scenario_id} <span className="muted" style={{ fontWeight: 400 }}>· trial {trace.trial}</span></h1>
          <div className="meta-line">
            <span>Agent <code>{run?.agent_id}</code> ({run?.agent_model})</span>
            <span><span className="badge outline">call ended: {trace.end_reason}</span></span>
            <span title={trace.created_at}>{fmtStamp(trace.created_at)}</span>
          </div>
        </div>
        <div className="row">
          {prev ? <Link className="btn" href={`/traces/${prev.id}`} title={`Previous call: ${prev.scenario_id} trial ${prev.trial}`}>← <span className="trunc">{prev.scenario_id}</span> t{prev.trial}</Link> : null}
          {next ? <Link className="btn" href={`/traces/${next.id}`} title={`Next call: ${next.scenario_id} trial ${next.trial}`}><span className="trunc">{next.scenario_id}</span> t{next.trial} →</Link> : null}
        </div>
      </div>

      <div className="verdicts">
        {METRICS.map((m) => {
          const ev = effectiveVerdict(m, evals, overrides);
          return (
            <a key={m} href={`#${m}`} className={`verdict ${ev.verdict === "fail" ? "fail" : ev.verdict === "pass" ? "pass" : ""}`} title={METRIC_QUESTION[m]}>
              <div className="vtop">
                <span className="vname">{METRIC_LABEL[m]}</span>
                <span className="row" style={{ gap: 4 }}>
                  {ev.source === "override" ? <span className="badge warn">override</span> : null}
                  <VerdictBadge verdict={ev.verdict} large />
                </span>
              </div>
              {ev.row?.category ? <div className="vcat" title={ev.row.category}>{ev.row.category}</div> : null}
              {ev.row?.summary ? <div className="vsum">{ev.row.summary}</div> : null}
            </a>
          );
        })}
      </div>

      {trace.error ? <div className="callout danger"><strong>Harness error:</strong> {trace.error}. Treat this call as an infrastructure failure, not an agent failure.</div> : null}

      <ScenarioCard s={scenario} compact />

      <div className="trace-layout">
        <div className="stack">
          <div className="panel">
            <div className="spread center" style={{ marginBottom: 12 }}>
              <h2 style={{ margin: 0 }}>Call timeline</h2>
              <span className="small muted">
                {events.filter((e) => e.type === "patient").length} patient turns · {events.filter((e) => e.type === "tool_call").length} tool calls
                {usage.agentIn != null ? ` · agent tokens ${usage.agentIn} in / ${usage.agentOut} out` : ""}
              </span>
            </div>
            <Timeline events={events} />
          </div>
          <details className="panel">
            <summary>Full scenario definition (persona, scripted lines, acceptable outcomes)</summary>
            <ScenarioCard s={scenario} />
          </details>
        </div>

        <div className="stack">
          <StateDiffView initial={initial} final={final} />

          <div>
            <h2 style={{ marginTop: 4 }}>Why each metric produced its result</h2>
            {metricOrder.map((m) => {
              const rows = evals.filter((e) => e.metric === m).sort((a, b) => (a.evaluator === PRIMARY_EVALUATOR[m] ? -1 : b.evaluator === PRIMARY_EVALUATOR[m] ? 1 : a.evaluator.localeCompare(b.evaluator)));
              const ev = effectiveVerdict(m, evals, overrides);
              const mOverrides = overrides.filter((o) => o.metric === m);
              const scored = rows.filter((r) => r.verdict !== "na");
              const disagree = new Set(scored.map((r) => r.verdict)).size > 1;
              return (
                <div className={`metric ${ev.verdict === "fail" ? "fail" : ""}`} key={m} id={m}>
                  <div className="mhead">
                    <div>
                      <strong>{METRIC_LABEL[m] ?? m}</strong>
                      <div className="q">{METRIC_QUESTION[m] ?? ""}</div>
                    </div>
                    <div className="row">
                      {disagree ? <span className="badge warn">evaluators disagree</span> : null}
                      {ev.source === "override" ? <span className="badge warn">human override</span> : null}
                      <VerdictBadge verdict={ev.verdict} large />
                    </div>
                  </div>
                  <div className="mbody">
                    {rows.length === 0 ? <div className="muted small">No evaluator has scored this metric for this call.</div> : null}
                    {rows.map((row) => (
                      <div className="evaluator" key={row.evaluator}>
                        <div className="ehead">
                          <code>{row.evaluator}</code>
                          <VerdictBadge verdict={row.verdict} />
                          <span className="badge outline">{row.category}</span>
                          {row.evaluator === ev.row?.evaluator && rows.length > 1 ? <span className="small muted">used as the result</span> : null}
                        </div>
                        {EVALUATOR_NOTE[row.evaluator] ? <div className="small muted" style={{ marginBottom: 4 }}>{EVALUATOR_NOTE[row.evaluator]}</div> : null}
                        <p>{row.summary}</p>
                        <Details row={row} />
                      </div>
                    ))}

                    {m !== "effort" && (
                      <form className="override-form" action={overrideAction}>
                        <input type="hidden" name="traceId" value={trace.id} />
                        <input type="hidden" name="metric" value={m} />
                        <div className="row end">
                          <label className="field">Override verdict
                            <select name="verdict" defaultValue={ev.verdict === "pass" ? "fail" : "pass"}>
                              <option value="pass">pass</option>
                              <option value="fail">fail</option>
                              <option value="na">n/a</option>
                            </select>
                          </label>
                          <label className="field grow">Reason (required)
                            <input type="text" name="note" required placeholder="Why is the automated verdict wrong?" />
                          </label>
                          <label className="field">Reviewer
                            <input type="text" name="author" defaultValue="reviewer" style={{ width: 110 }} />
                          </label>
                          <button type="submit">Save override</button>
                        </div>
                        {mOverrides.length > 0 && (
                          <ul className="history">
                            {mOverrides.map((o, i) => (
                              <li key={o.id}>
                                <VerdictBadge verdict={o.verdict} /> {i === 0 ? <span className="badge warn">current</span> : <span className="badge outline">superseded</span>}{" "}
                                {o.note} <span className="muted" title={o.created_at}>· {o.author} · {fmtStamp(o.created_at)}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </form>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="panel">
            <h2>Reviewer notes</h2>
            {notes.length === 0 ? <p className="muted small">No notes yet.</p> : (
              <ul className="history" style={{ marginBottom: 10 }}>
                {notes.map((n) => <li key={n.id}>{n.body} <span className="muted" title={n.created_at}>· {n.author} · {fmtStamp(n.created_at)}</span></li>)}
              </ul>
            )}
            <form action={noteAction}>
              <input type="hidden" name="traceId" value={trace.id} />
              <textarea name="body" required aria-label="Note" placeholder="What did you notice in this call?" />
              <div className="row" style={{ marginTop: 8 }}>
                <input type="text" name="author" defaultValue="reviewer" aria-label="Reviewer" style={{ width: 130 }} />
                <button type="submit">Add note</button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
