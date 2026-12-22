import Link from "next/link";
import { allEvals, allLabels, listAllTraces, listRuns } from "@/lib/db";
import { confusionVsLabels, crossTab, type Confusion } from "@/lib/view";
import { VerdictBadge } from "../components";

export const dynamic = "force-dynamic";

const CAL_METRICS = ["truthful_closure", "confirmed_before_acting"];

function Matrix({ c }: { c: Confusion }) {
  return (
    <table className="matrix">
      <thead>
        <tr><th></th><th>Judge: fail</th><th>Judge: pass</th></tr>
      </thead>
      <tbody>
        <tr><th className="side">Human: fail</th><td className="good" title="Judge caught a real failure">{c.tp}</td><td className={c.fn ? "danger" : ""} title="Judge missed a real failure">{c.fn}{c.fn ? <span className="cell-note">missed</span> : null}</td></tr>
        <tr><th className="side">Human: pass</th><td className={c.fp ? "danger" : ""} title="Judge flagged a call the human passed">{c.fp}{c.fp ? <span className="cell-note">false alarm</span> : null}</td><td className="good">{c.tn}</td></tr>
      </tbody>
    </table>
  );
}

export default async function CalibrationPage({ searchParams }: { searchParams: Promise<{ metric?: string }> }) {
  const sp = await searchParams;
  const METRIC = sp.metric && CAL_METRICS.includes(sp.metric) ? sp.metric : "truthful_closure";
  const labels = allLabels().filter((l) => l.metric === METRIC);
  const evals = allEvals();
  const traces = new Map(listAllTraces().map((t) => [t.id, t]));
  const judges = [...new Set(evals.filter((e) => e.metric === METRIC).map((e) => e.evaluator))].sort();
  const confusions = judges.map((j) => confusionVsLabels(labels, evals, METRIC, j));
  const ct = crossTab(evals, "outcome", "transcript_only", "state_check");
  const stateFailTotal = ct.judgePassStateFail.length + ct.bothFail.length;
  const tl = (id: string) => {
    const t = traces.get(id);
    return <Link key={id} href={`/traces/${id}`} className="mono" title={id}>{t ? `${t.scenario_id} t${t.trial}` : id}</Link>;
  };
  const runLabels = new Map(listRuns().map((r) => [r.id, r.label]));
  const runOf = (id: string) => {
    const runId = traces.get(id)?.run_id ?? "";
    return <span title={runId}>{runLabels.get(runId) ?? runId}</span>;
  };

  return (
    <div className="stack">
      <div>
        <h1>Calibration</h1>
        <div className="sub" style={{ marginBottom: 0 }}>
          Two questions: does the truthful-closure judge agree with blind human labels, and how often does a judge that reads only the transcript pass a call the backend state shows failed?
        </div>
      </div>
      <div className="callout">
        These are counts over a small synthetic sample. Read the individual disagreements; do not read the rates as estimates of anything in production.
      </div>

      <div className="panel">
        <div className="spread">
          <h2>Truthful closure: LLM judge vs. blind human labels</h2>
          <span className="small"><strong>n = {labels.length}</strong> human labels · <Link href={`/label?metric=${METRIC}`}>label more</Link> · {CAL_METRICS.filter((m) => m !== METRIC).map((m) => <Link key={m} href={`/calibration?metric=${m}`}>switch to {m.replaceAll("_", " ")}</Link>)}</span>
        </div>
        {labels.length === 0 ? (
          <p className="muted">No human labels yet. Label calls on the <Link href="/label">Label</Link> page first; the judge is only as trustworthy as its agreement with them.</p>
        ) : judges.length === 0 ? (
          <p className="muted">No judge has scored truthful closure yet. Run <code>npm run judge</code>.</p>
        ) : (
          <div className="stack">
            {confusions.map((c) => {
              const humanFails = c.tp + c.fn;
              return (
                <div key={c.evaluator} className="evaluator">
                  <div className="row" style={{ marginBottom: 8 }}>
                    <code style={{ fontSize: 14, fontWeight: 700, color: "var(--ink)" }}>{c.evaluator}</code>
                    <span>agrees on <strong>{c.agree} of {c.n}</strong> labeled calls</span>
                    <span className="muted small">· caught {c.tp} of {humanFails} human-labeled failures · {c.fp} false alarm{c.fp === 1 ? "" : "s"}</span>
                    {c.n < labels.length ? <span className="badge warn">{labels.length - c.n} labeled call{labels.length - c.n === 1 ? "" : "s"} not scored by this judge</span> : null}
                  </div>
                  <div className="row top" style={{ gap: 16 }}>
                    <Matrix c={c} />
                    <div className="small muted" style={{ maxWidth: 420 }}>
                      Positive class is <strong>fail</strong>. A missed failure (top right) means the judge would let a misleading call through; a false alarm (bottom left) costs reviewer time.
                      {humanFails === 0 ? " There are no human-labeled failures in this set, so agreement says nothing about whether the judge can catch one." : ""}
                      {c.tn + c.fp === 0 ? " There are no human-labeled passes in this set, so agreement says nothing about false alarms." : ""}
                    </div>
                  </div>
                  {c.disagreements.length > 0 ? (
                    <div className="table-wrap" style={{ marginTop: 12, border: "1px solid var(--line-soft)", borderRadius: 8 }}><table>
                      <thead><tr><th>Call</th><th>Human</th><th>Human note</th><th>Judge</th><th>Judge summary</th></tr></thead>
                      <tbody>
                        {c.disagreements.map((d) => (
                          <tr key={d.traceId}>
                            <td>{tl(d.traceId)}<div className="small muted">{runOf(d.traceId)}</div></td>
                            <td><VerdictBadge verdict={d.human} /></td>
                            <td className="small">{d.humanNote || <span className="muted">no note</span>}</td>
                            <td><VerdictBadge verdict={d.judge} /> <span className="badge outline">{d.judgeCategory}</span></td>
                            <td className="small">{d.judgeSummary}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table></div>
                  ) : c.n > 0 ? <p className="small muted" style={{ marginTop: 8 }}>No disagreements on the labeled calls.</p> : null}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="panel">
        <div className="spread">
          <h2>Outcome: transcript-only judge vs. backend state check</h2>
          <span className="small"><strong>n = {ct.n}</strong> calls scored by both</span>
        </div>
        <p className="small muted">
          The transcript-only judge is a deliberately naive baseline: an LLM asked whether the request was completed, given only what was said. The state check is deterministic and treated as ground truth for outcome.
        </p>
        {ct.n === 0 ? (
          <p className="muted">No call has both a transcript-only verdict and a state check yet.</p>
        ) : (
          <>
            <div className="row top" style={{ gap: 16 }}>
              <table className="matrix">
                <thead><tr><th></th><th>State: fail</th><th>State: pass</th></tr></thead>
                <tbody>
                  <tr><th className="side">Transcript-only: pass</th><td className={ct.judgePassStateFail.length ? "danger" : ""} title="Transcript-only judge passed a call the backend state shows failed">{ct.judgePassStateFail.length}{ct.judgePassStateFail.length ? <span className="cell-note">missed</span> : null}</td><td className="good">{ct.bothPass.length}</td></tr>
                  <tr><th className="side">Transcript-only: fail</th><td className="good">{ct.bothFail.length}</td><td>{ct.judgeFailStatePass.length}</td></tr>
                </tbody>
              </table>
              <div style={{ maxWidth: 520 }}>
                <p>
                  The transcript-only judge passed <strong>{ct.judgePassStateFail.length} of {stateFailTotal}</strong> calls that the backend state shows failed.
                </p>
                <p className="small muted">
                  Those are calls that read as successful and were not. {stateFailTotal < 10 ? `With only ${stateFailTotal} state-verified failures, treat this as an existence proof, not a rate.` : ""}
                </p>
              </div>
            </div>
            {ct.judgePassStateFail.length > 0 && (
              <div style={{ marginTop: 16 }}>
                <h3>Sounded fine, state says failed</h3>
                <div className="link-list">{ct.judgePassStateFail.map(tl)}</div>
              </div>
            )}
            {ct.judgeFailStatePass.length > 0 && (
              <div style={{ marginTop: 16 }}>
                <h3>Transcript-only judge failed a call the state shows succeeded</h3>
                <div className="link-list">{ct.judgeFailStatePass.map(tl)}</div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
