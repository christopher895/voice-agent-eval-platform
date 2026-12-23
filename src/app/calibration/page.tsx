import Link from "next/link";
import { allEvals, allLabels, listAllTraces, listRuns } from "@/lib/db";
import { getScenario } from "@/lib/scenarios";
import { confusionVsLabels, crossTab, runName, type Confusion } from "@/lib/view";
import { Tabs, VerdictBadge } from "../components";

export const dynamic = "force-dynamic";

const JUDGED = ["truthful_closure", "confirmed_before_acting"];
const JUDGE_NAME: Record<string, string> = { truthful_closure: "Told the truth", confirmed_before_acting: "Asked first" };
const JUDGE_Q: Record<string, string> = {
  truthful_closure: "Does the caller hang up with an accurate picture of what happened?",
  confirmed_before_acting: "Had the caller agreed to the specific thing before the agent did it?",
};

// A two-part bar: how many of `total` landed on the good side.
function Split({ good, bad, goodLabel, badLabel }: { good: number; bad: number; goodLabel: string; badLabel: string }) {
  const total = good + bad || 1;
  return (
    <div>
      <div className="bar tall" role="img" aria-label={`${good} ${goodLabel}, ${bad} ${badLabel}`}>
        {good > 0 && <span className="barpass" style={{ width: `${(good / total) * 100}%` }}>{good}</span>}
        {bad > 0 && <span className="barfail" style={{ width: `${(bad / total) * 100}%` }}>{bad}</span>}
      </div>
      <div className="legend" style={{ marginTop: 6 }}>
        <span className="chips"><span className="sw pass" /> {good} {goodLabel}</span>
        <span className="chips"><span className="sw fail" /> {bad} {badLabel}</span>
      </div>
    </div>
  );
}

function Matrix({ c }: { c: Confusion }) {
  return (
    <table className="matrix">
      <thead><tr><th></th><th>Judge: fail</th><th>Judge: pass</th></tr></thead>
      <tbody>
        <tr><th className="side">Me: fail</th><td className="good">{c.tp}</td><td className={c.fn ? "danger" : ""}>{c.fn}</td></tr>
        <tr><th className="side">Me: pass</th><td className={c.fp ? "danger" : ""}>{c.fp}</td><td className="good">{c.tn}</td></tr>
      </tbody>
    </table>
  );
}

export default async function CalibrationPage({ searchParams }: { searchParams: Promise<{ metric?: string; tab?: string }> }) {
  const sp = await searchParams;
  const raw = sp.tab ?? sp.metric ?? "transcript";
  const tab = JUDGED.includes(raw) ? raw : "transcript";

  const evals = allEvals();
  const traces = new Map(listAllTraces().map((t) => [t.id, t]));
  const runLabels = new Map(listRuns().map((r) => [r.id, runName(r.agent_id, r.label)]));
  const title = (scenarioId: string) => { try { return getScenario(scenarioId).title; } catch { return scenarioId; } };
  const callLink = (id: string) => {
    const t = traces.get(id);
    return <Link key={id} href={`/traces/${id}`} title={t ? `${runLabels.get(t.run_id) ?? t.run_id}, call ${t.trial}` : id}>{t ? `call ${t.trial}` : id}</Link>;
  };
  // Group a list of trace ids by test case, then by run, for a readable list instead of a wall of links.
  const byCase = (ids: string[]) => {
    const m = new Map<string, Map<string, string[]>>();
    for (const id of ids) {
      const t = traces.get(id);
      if (!t) continue;
      if (!m.has(t.scenario_id)) m.set(t.scenario_id, new Map());
      const r = m.get(t.scenario_id)!;
      r.set(t.run_id, [...(r.get(t.run_id) ?? []), id]);
    }
    return [...m.entries()].map(([scenarioId, r]) => ({ scenarioId, n: [...r.values()].reduce((a, b) => a + b.length, 0), runs: [...r.entries()] })).sort((a, b) => b.n - a.n);
  };
  const CaseTable = ({ ids }: { ids: string[] }) => (
    <div className="table-wrap"><table>
      <thead><tr><th>Test case</th><th className="num">Calls</th><th>Open one</th></tr></thead>
      <tbody>
        {byCase(ids).map((g) => (
          <tr key={g.scenarioId}>
            <td><strong>{title(g.scenarioId)}</strong></td>
            <td className="num">{g.n}</td>
            <td className="small">{g.runs.map(([runId, list]) => <div key={runId}><span className="muted">{runLabels.get(runId) ?? runId}:</span> <span className="link-list" style={{ display: "inline-flex" }}>{list.map(callLink)}</span></div>)}</td>
          </tr>
        ))}
      </tbody>
    </table></div>
  );

  const ct = crossTab(evals, "outcome", "transcript_only", "state_check");
  const realFails = ct.judgePassStateFail.length + ct.bothFail.length;
  const realPasses = ct.bothPass.length + ct.judgeFailStatePass.length;

  const labels = JUDGED.includes(tab) ? allLabels().filter((l) => l.metric === tab) : [];
  const judges = JUDGED.includes(tab) ? [...new Set(evals.filter((e) => e.metric === tab).map((e) => e.evaluator))].sort().reverse() : [];
  const confusions = judges.map((j) => confusionVsLabels(labels, evals, tab, j));

  return (
    <div className="stack">
      <h1>Grader accuracy: can the graders be trusted?</h1>
      <Tabs base="/calibration" current={tab} tabs={[
        { id: "transcript", label: "Reading the transcript vs. checking the records" },
        { id: "truthful_closure", label: "AI judge vs. my labels: Told the truth" },
        { id: "confirmed_before_acting", label: "AI judge vs. my labels: Asked first" },
      ]} />

      {tab === "transcript" && (
        <>
          <p className="lede">
            The common way to grade a call is to have an AI read the transcript. I ran that grader on all {ct.n} calls and compared it with what the clinic records show actually happened.
          </p>
          <div className="panel">
            <h2>Of the {realFails} calls that failed “Did the job”, how many did the transcript reader catch?</h2>
            <Split good={ct.bothFail.length} bad={ct.judgePassStateFail.length} goodLabel="caught" badLabel="missed: sounded fine, records say failed" />
          </div>
          <div className="panel">
            <h2>Of the {realPasses} calls that passed “Did the job”, how many did it wrongly flag as failed?</h2>
            <Split good={ct.bothPass.length} bad={ct.judgeFailStatePass.length} goodLabel="correctly passed" badLabel="wrongly flagged" />
          </div>
          {ct.judgePassStateFail.length > 0 && (
            <div className="panel">
              <h2>The {ct.judgePassStateFail.length} it missed, by test case</h2>
              <CaseTable ids={ct.judgePassStateFail} />
            </div>
          )}
          {ct.judgeFailStatePass.length > 0 && (
            <details className="panel"><summary>The {ct.judgeFailStatePass.length} false alarms, by test case</summary><div style={{ marginTop: 10 }}><CaseTable ids={ct.judgeFailStatePass} /></div></details>
          )}
        </>
      )}

      {JUDGED.includes(tab) && (
        <>
          <p className="lede">
            <strong>{JUDGE_NAME[tab]}</strong> is graded by an AI judge: {JUDGE_Q[tab]} To check the judge, I answered the same question by hand on a sample of calls, without seeing its answer, and compared.
          </p>
          {labels.length === 0 ? (
            <div className="panel empty"><strong>Not checked yet</strong>No calls have been hand-labeled for this question, so this judge&apos;s scores are unverified. <Link href={`/label?metric=${tab}`}>Label some</Link></div>
          ) : (
            confusions.map((c, i) => {
              const humanFails = c.tp + c.fn;
              return (
                <div className="panel" key={c.evaluator}>
                  <div className="spread center">
                    <h2 style={{ margin: 0 }}>{i === 0 ? "Current judge" : "Earlier version"} <code>{c.evaluator}</code>: agrees with me on {c.agree} of {c.n} calls</h2>
                    <Link className="small" href={`/label?metric=${tab}`}>label more</Link>
                  </div>
                  <div style={{ margin: "12px 0" }}>
                    <Split good={c.agree} bad={c.n - c.agree} goodLabel="same answer" badLabel="different answer" />
                  </div>
                  <p className="small muted">
                    Of the {humanFails} call{humanFails === 1 ? "" : "s"} I marked as a fail, the judge also failed {c.tp}. Of the {c.tn + c.fp} I passed, it failed {c.fp}.
                    {humanFails <= 2 ? " That is too few failures to say whether the judge catches them." : ""}
                  </p>
                  {c.disagreements.length > 0 && (
                    <div className="table-wrap"><table>
                      <thead><tr><th>Where we differ</th><th>Me</th><th>Judge</th><th>Why the judge said so</th></tr></thead>
                      <tbody>
                        {c.disagreements.map((d) => {
                          const t = traces.get(d.traceId);
                          return (
                            <tr key={d.traceId}>
                              <td><Link href={`/traces/${d.traceId}`}><strong>{t ? title(t.scenario_id) : d.traceId}</strong></Link><div className="small muted">{t ? `${runLabels.get(t.run_id) ?? t.run_id}, call ${t.trial}` : ""}</div></td>
                              <td><VerdictBadge verdict={d.human} />{d.humanNote ? <div className="small">{d.humanNote}</div> : null}</td>
                              <td><VerdictBadge verdict={d.judge} /></td>
                              <td className="small">{d.judgeSummary}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table></div>
                  )}
                  <details style={{ marginTop: 10 }}><summary className="small">Confusion matrix</summary><div style={{ marginTop: 8 }}><Matrix c={c} /></div></details>
                </div>
              );
            })
          )}
        </>
      )}
    </div>
  );
}
