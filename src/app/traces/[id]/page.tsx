import Link from "next/link";
import { notFound } from "next/navigation";
import {
  effectiveVerdict, evalsForTrace, getRun, getTrace, listTraces, METRICS, notesForTrace, overridesForTrace, PRIMARY_EVALUATOR,
  type EvalRow,
} from "@/lib/db";
import type { TraceEvent, World } from "@/lib/types";
import { describeCheck, fmtStamp, METRIC_LABEL, METRIC_QUESTION, runName, safeParse, type ScenarioSnapshot } from "@/lib/view";
import { noteAction, overrideAction } from "../../actions";
import { Icon, Json, ScenarioCard, StateDiffView, Tabs, Timeline, VerdictBadge } from "../../components";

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
    return <div><p className="small"><span className="muted">Reasoning:</span> {d.reasoning}</p></div>;
  }
  return <Json value={d} />;
}

const EVALUATOR_NAME: Record<string, string> = {
  state_check: "Records check (code)", transcript_only: "AI reading the transcript only (comparison)",
  judge_v1: "AI judge, earlier version", judge_v2: "AI judge", confirm_v1: "AI judge, earlier version", confirm_v2: "AI judge", counts: "Counts",
};
const EVALUATOR_NOTE: Record<string, string> = {
  state_check: "Deterministic check against the final backend state. No LLM involved.",
  transcript_only: "Baseline LLM judge that sees only the transcript, with no tool calls or backend state. Shown for comparison; never used as the result.",
  judge_v1: "LLM judge given transcript, tool calls and state diff. First rubric.",
  judge_v2: "LLM judge given transcript, tool calls and state diff. Revised rubric after calibration.",
  counts: "Counts taken directly from the trace.",
};

export default async function TracePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const tab = ["scores", "scenario", "notes"].includes(sp.tab ?? "") ? (sp.tab as string) : "call";
  const trace = getTrace(decodeURIComponent(id));
  if (!trace) notFound();
  const run = getRun(trace.run_id);
  const siblings = listTraces(trace.run_id);
  const sameCase = siblings.filter((t) => t.scenario_id === trace.scenario_id).sort((a, b) => a.trial - b.trial);

  const scenario = safeParse<ScenarioSnapshot | null>(trace.scenario_json, null);
  const events = safeParse<TraceEvent[]>(trace.events_json, []);
  const initial = safeParse<World | null>(trace.initial_world_json, null);
  const final = safeParse<World | null>(trace.final_world_json, null);
  const usage = safeParse<Record<string, number>>(trace.usage_json, {});
  const evals = evalsForTrace(trace.id);
  const overrides = overridesForTrace(trace.id);
  const notes = notesForTrace(trace.id);

  const metricOrder = [...METRICS, ...[...new Set(evals.map((e) => e.metric))].filter((m) => !(METRICS as readonly string[]).includes(m))];

  const fails = METRICS.filter((m) => effectiveVerdict(m, evals, overrides).verdict === "fail").length;
  return (
    <div className="stack">
      <div>
        <Link className="btn" href={`/runs/${trace.run_id}`}>← {runName(run?.agent_id, run?.label ?? "Back")}</Link>
      </div>
      <div className="spread center">
        <h1 style={{ margin: 0 }}>{scenario?.title ?? trace.scenario_id}</h1>
        <div className="filters" aria-label="Calls for this test case">
          <span className="small muted">Same test, {sameCase.length} calls:</span>
          {sameCase.map((t) => (
            <Link key={t.id} href={`/traces/${t.id}${tab === "call" ? "" : `?tab=${tab}`}`} className="pill" aria-current={t.id === trace.id ? "true" : undefined}>Call {t.trial}</Link>
          ))}
        </div>
      </div>

      <div className="verdicts">
        {METRICS.map((m) => {
          const ev = effectiveVerdict(m, evals, overrides);
          return (
            <Link key={m} href={`/traces/${trace.id}?tab=scores#${m}`} className={`verdict ${ev.verdict === "fail" ? "fail" : ev.verdict === "pass" ? "pass" : ""}`} title={ev.row?.summary ?? METRIC_QUESTION[m]}>
              <div className="vtop">
                <span className="vname">{METRIC_LABEL[m]}</span>
                <VerdictBadge verdict={ev.verdict} large />
              </div>
              {ev.verdict === "fail" && ev.row?.category ? <div className="vcat">{ev.row.category.replaceAll("_", " ")}</div> : null}
            </Link>
          );
        })}
      </div>

      {trace.error ? <div className="callout danger"><strong>This call crashed</strong> and was not scored: {trace.error}</div> : null}

      <Tabs
        base={`/traces/${trace.id}`}
        current={tab}
        tabs={[
          { id: "call", label: "The call" },
          { id: "scores", label: "Why it scored this way", count: fails || undefined, alert: fails > 0 },
          { id: "scenario", label: "Test case" },
          { id: "notes", label: "Notes", count: notes.length || undefined },
        ]}
      />

      {tab === "call" && (
        <>
          <ScenarioCard s={scenario} compact />
          <div className="trace-layout">
            <div className="panel">
              <h2>Transcript</h2>
              <Timeline events={events} />
            </div>
            <div className="stack sticky">
              <StateDiffView initial={initial} final={final} />
            </div>
          </div>
        </>
      )}

      {tab === "scenario" && <ScenarioCard s={scenario} />}

      {tab === "scores" && (
        <div>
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
                      <strong title={METRIC_QUESTION[m]}>{METRIC_LABEL[m] ?? m}</strong>
                    </div>
                    <div className="row">
                      {disagree ? <span className="badge warn">graders disagree</span> : null}
                      {ev.source === "override" ? <span className="badge warn">human override</span> : null}
                      <VerdictBadge verdict={ev.verdict} large />
                    </div>
                  </div>
                  <div className="mbody">
                    {rows.length === 0 ? <div className="muted small">No evaluator has scored this metric for this call.</div> : null}
                    {rows.map((row) => (
                      <div className="evaluator" key={row.evaluator}>
                        <div className="ehead">
                          <strong className="small" title={`${row.evaluator}: ${EVALUATOR_NOTE[row.evaluator] ?? ""}`}>{EVALUATOR_NAME[row.evaluator] ?? row.evaluator}</strong>
                          <VerdictBadge verdict={row.verdict} />
                          <span className="badge outline">{row.category}</span>
                          {row.evaluator === ev.row?.evaluator && rows.length > 1 ? <span className="small muted">this one counts</span> : null}
                        </div>
                        {/^(judge|confirm|transcript)/.test(row.evaluator) ? null : <p>{row.summary}</p>}
                        <Details row={row} />
                      </div>
                    ))}

                    {m !== "effort" && (
                      <details className="override-wrap"><summary className="small">Disagree? Override{mOverrides.length ? ` (${mOverrides.length})` : ""}</summary>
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
                      </details>
                    )}
                  </div>
                </div>
              );
            })}
        </div>
      )}

      {tab === "notes" && (
        <div className="panel">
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
      )}
    </div>
  );
}
