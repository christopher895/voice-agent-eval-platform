import Link from "next/link";
import { allEvals, allLabels, listAllTraces, listRuns } from "@/lib/db";
import { confusionVsLabels, crossTab, type Confusion } from "@/lib/view";
import { Tabs, VerdictBadge } from "../components";

export const dynamic = "force-dynamic";

const CAL_METRICS = ["truthful_closure", "confirmed_before_acting"];

function Matrix({ c }: { c: Confusion }) {
  return (
    <table className="matrix">
      <thead>
        <tr><th></th><th>Judge: fail</th><th>Judge: pass</th></tr>
      </thead>
      <tbody>
        <tr><th className="side">Me: fail</th><td className="good" title="Judge caught a real failure">{c.tp}</td><td className={c.fn ? "danger" : ""} title="Judge missed a real failure">{c.fn}{c.fn ? <span className="cell-note">missed</span> : null}</td></tr>
        <tr><th className="side">Me: pass</th><td className={c.fp ? "danger" : ""} title="Judge flagged a call the human passed">{c.fp}{c.fp ? <span className="cell-note">false alarm</span> : null}</td><td className="good">{c.tn}</td></tr>
      </tbody>
    </table>
  );
}

export default async function CalibrationPage({ searchParams }: { searchParams: Promise<{ metric?: string; tab?: string }> }) {
  const sp = await searchParams;
  const tab = sp.tab ?? sp.metric ?? "truthful_closure";
  const METRIC = CAL_METRICS.includes(tab) ? tab : "truthful_closure";
  const showTranscript = tab === "transcript";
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
      <h1>Can we trust the AI judges?</h1>
      <Tabs base="/calibration" current={showTranscript ? "transcript" : METRIC} tabs={[
        { id: "truthful_closure", label: "Told the truth: judge vs. me" },
        { id: "confirmed_before_acting", label: "Asked first: judge vs. me" },
        { id: "transcript", label: "Transcript-only vs. database", count: ct.judgePassStateFail.length, alert: ct.judgePassStateFail.length > 0 },
      ]} />

      {!showTranscript && (
      <div className="panel">
        <div className="spread">
          <h2>AI judge vs. my hand labels</h2>
          <span className="small"><strong>{labels.length}</strong> calls labeled · <Link href={`/label?metric=${METRIC}`}>label more</Link></span>
        </div>
        {labels.length === 0 ? (
          <p className="muted">No hand labels yet.</p>
        ) : judges.length === 0 ? (
          <p className="muted">No judge has scored this yet.</p>
        ) : (
          <div className="stack">
            {confusions.map((c) => {
              const humanFails = c.tp + c.fn;
              return (
                <div key={c.evaluator} className="evaluator">
                  <div className="row" style={{ marginBottom: 8 }}>
                    <code style={{ fontSize: 14, fontWeight: 700, color: "var(--ink)" }}>{c.evaluator}</code>
                    <span>agrees on <strong>{c.agree} of {c.n}</strong></span>
                    <span className="muted small">· caught {c.tp} of {humanFails} failures · {c.fp} false alarm{c.fp === 1 ? "" : "s"}</span>
                    {c.n < labels.length ? <span className="badge warn">{labels.length - c.n} labeled call{labels.length - c.n === 1 ? "" : "s"} not scored by this judge</span> : null}
                  </div>
                  <div className="row top" style={{ gap: 16 }}>
                    <Matrix c={c} />
                    <div className="small muted" style={{ maxWidth: 320 }}>
                      {humanFails === 0 ? "I labeled no failures here, so this says nothing about whether the judge can catch one." : "Top right is the dangerous box: a real failure the judge let through."}
                    </div>
                  </div>
                  {c.disagreements.length > 0 ? (
                    <div className="table-wrap" style={{ marginTop: 12, border: "1px solid var(--line-soft)", borderRadius: 8 }}><table>
                      <thead><tr><th>Call</th><th>Me</th><th>My note</th><th>Judge</th><th>Judge said</th></tr></thead>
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

      )}

      {showTranscript && (
      <div className="panel">
        <div className="spread">
          <h2>Reading the transcript vs. checking the database</h2>
          <span className="small"><strong>{ct.n}</strong> calls</span>
        </div>
        {ct.n === 0 ? (
          <p className="muted">No call has both a transcript-only verdict and a state check yet.</p>
        ) : (
          <>
            <div className="row top" style={{ gap: 16 }}>
              <table className="matrix">
                <thead><tr><th></th><th>Database: fail</th><th>Database: pass</th></tr></thead>
                <tbody>
                  <tr><th className="side">Transcript: pass</th><td className={ct.judgePassStateFail.length ? "danger" : ""} title="Transcript-only judge passed a call the backend state shows failed">{ct.judgePassStateFail.length}{ct.judgePassStateFail.length ? <span className="cell-note">missed</span> : null}</td><td className="good">{ct.bothPass.length}</td></tr>
                  <tr><th className="side">Transcript: fail</th><td className="good">{ct.bothFail.length}</td><td>{ct.judgeFailStatePass.length}</td></tr>
                </tbody>
              </table>
              <div style={{ maxWidth: 520 }}>
                <p>
                  An AI that only read the transcript passed <strong>{ct.judgePassStateFail.length} of {stateFailTotal}</strong> calls that actually failed.
                </p>
              </div>
            </div>
            {ct.judgePassStateFail.length > 0 && (
              <div style={{ marginTop: 16 }}>
                <h3>Sounded fine, actually failed</h3>
                <div className="link-list">{ct.judgePassStateFail.map(tl)}</div>
              </div>
            )}
            {ct.judgeFailStatePass.length > 0 && (
              <div style={{ marginTop: 16 }}>
                <h3>Sounded wrong, actually fine</h3>
                <div className="link-list">{ct.judgeFailStatePass.map(tl)}</div>
              </div>
            )}
          </>
        )}
      </div>
      )}
    </div>
  );
}
