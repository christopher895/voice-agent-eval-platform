import Link from "next/link";
import { evalsForRun, getRun, listRuns, listTraces, METRICS, overridesForRun } from "@/lib/db";
import { buildGrid, compareGrids, METRIC_LABEL, pct, summarize } from "@/lib/view";
import { CellView, Icon, KindBadge, Legend } from "../components";

export const dynamic = "force-dynamic";

function Picker({ a, b }: { a?: string; b?: string }) {
  const runs = listRuns();
  if (runs.length < 2) return <div className="panel empty"><strong>Two runs are needed to compare</strong>{runs.length} recorded so far. Start another from the <Link href="/">Runs</Link> page.</div>;
  return (
    <div className="panel">
      <form className="inline" action="/compare" method="get">
        <label className="field">A (before)
          <select name="a" defaultValue={a ?? runs[1]?.id}>{runs.map((r) => <option key={r.id} value={r.id}>{r.label} · {r.id}</option>)}</select>
        </label>
        <label className="field">B (after)
          <select name="b" defaultValue={b ?? runs[0]?.id}>{runs.map((r) => <option key={r.id} value={r.id}>{r.label} · {r.id}</option>)}</select>
        </label>
        <button className="primary" type="submit">Compare</button>
      </form>
    </div>
  );
}

const TAG_CLASS: Record<string, string> = { regressed: "fail", improved: "pass", mixed: "warn", same: "", only_a: "", only_b: "" };

export default async function ComparePage({ searchParams }: { searchParams: Promise<{ a?: string; b?: string }> }) {
  const sp = await searchParams;
  const runA = sp.a ? getRun(sp.a) : undefined;
  const runB = sp.b ? getRun(sp.b) : undefined;

  if (!runA || !runB) {
    return (
      <div className="stack">
        <div><h1>Compare runs</h1><div className="sub">Pick two runs to see which metrics moved and which scenarios improved or regressed.</div></div>
        <Picker a={sp.a} b={sp.b} />
      </div>
    );
  }

  const gridA = buildGrid(listTraces(runA.id), evalsForRun(runA.id), overridesForRun(runA.id));
  const gridB = buildGrid(listTraces(runB.id), evalsForRun(runB.id), overridesForRun(runB.id));
  const sumA = summarize(gridA);
  const sumB = summarize(gridB);
  const rows = compareGrids(gridA, gridB);
  const counts = rows.reduce<Record<string, number>>((acc, r) => ((acc[r.tag] = (acc[r.tag] ?? 0) + 1), acc), {});
  const samePrompt = runA.agent_prompt === runB.agent_prompt && runA.agent_model === runB.agent_model;

  return (
    <div className="stack loose">
      <div>
        <h1>Compare runs</h1>
        <div className="sub" style={{ marginBottom: 0, maxWidth: "none" }}>
          <span className="badge outline">A</span> <Link href={`/runs/${runA.id}`} title={runA.id}><strong>{runA.label}</strong></Link> (<code>{runA.agent_id}</code>, {runA.agent_model}, {runA.trials} trials){" "}
          → <span className="badge outline">B</span> <Link href={`/runs/${runB.id}`} title={runB.id}><strong>{runB.label}</strong></Link> (<code>{runB.agent_id}</code>, {runB.agent_model}, {runB.trials} trials)
        </div>
      </div>
      <Picker a={runA.id} b={runB.id} />

      {samePrompt && <div className="callout">Both runs use the same agent prompt and model. Any difference below is run-to-run noise, which is a useful measure of how much movement to ignore.</div>}

      <div className="kpis">
        {METRICS.map((m) => {
          const ra = sumA[m].scored ? sumA[m].pass / sumA[m].scored : null;
          const rb = sumB[m].scored ? sumB[m].pass / sumB[m].scored : null;
          const delta = ra !== null && rb !== null ? Math.round((rb - ra) * 100) : null;
          return (
            <div className="kpi" key={m}>
              <div className="label">{METRIC_LABEL[m]}</div>
              <div className="value">
                {pct(sumA[m].pass, sumA[m].scored)}<span className="arrow">→</span>{pct(sumB[m].pass, sumB[m].scored)}
                {delta !== null && <small className={`delta ${delta > 0 ? "up" : delta < 0 ? "down" : "flat"}`}>{delta > 0 ? "+" : ""}{delta} pts</small>}
              </div>
              <div className="small muted">A {sumA[m].pass}/{sumA[m].scored} calls · B {sumB[m].pass}/{sumB[m].scored} calls</div>
            </div>
          );
        })}
      </div>

      <div>
      <div className="row" style={{ marginBottom: 10 }}>
        <h2 style={{ margin: 0 }}>Scenarios</h2>
        <span className="badge fail"><Icon name="down" />{counts.regressed ?? 0} regressed</span>
        <span className="badge warn">{counts.mixed ?? 0} mixed</span>
        <span className="badge pass"><Icon name="up" />{counts.improved ?? 0} improved</span>
        <span className="badge">{counts.same ?? 0} same</span>
        <span className="small muted">A scenario is tagged by comparing its pass fraction per metric. With few trials, a one-trial difference is within noise; open the traces before concluding.</span>
      </div>

      <div className="panel tight table-wrap">
        <table>
          <thead>
            <tr>
              <th rowSpan={2}>Scenario</th>
              <th rowSpan={2}>Change</th>
              {METRICS.map((m) => <th key={m} colSpan={2} className="center group-a">{METRIC_LABEL[m]}</th>)}
            </tr>
            <tr>{METRICS.map((m) => [<th key={`${m}a`} className="group-a">A</th>, <th key={`${m}b`}>B</th>])}</tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.scenarioId} className={r.tag === "regressed" || r.tag === "mixed" ? "flag-regressed" : r.tag === "improved" ? "flag-improved" : ""}>
                <td className="scn">
                  <strong>{r.scenario?.title ?? r.scenarioId}</strong> <KindBadge kind={r.scenario?.kind} />
                  <div className="small muted mono">{r.scenarioId}</div>
                </td>
                <td className="change">
                  <span className={`badge ${TAG_CLASS[r.tag]}`}>{r.tag === "regressed" ? <Icon name="down" /> : r.tag === "improved" ? <Icon name="up" /> : null}{r.tag.replace("_", " ")}</span>
                  <div className="small muted">
                    {METRICS.filter((m) => r.perMetric[m] === "up" || r.perMetric[m] === "down").map((m) => `${METRIC_LABEL[m]} ${r.perMetric[m] === "up" ? "↑" : "↓"}`).join(", ")}
                  </div>
                </td>
                {METRICS.map((m) => [
                  <td key={`${m}a`} className="cellcol group-a"><CellView cell={r.a?.cells[m]} /></td>,
                  <td key={`${m}b`} className={`cellcol ${r.perMetric[m] === "down" ? "cell-down" : r.perMetric[m] === "up" ? "cell-up" : ""}`}>
                    <CellView cell={r.b?.cells[m]} />
                    {r.perMetric[m] === "down" ? <div className="cell-flag"><Icon name="down" size={10} />worse</div> : r.perMetric[m] === "up" ? <div className="cell-flag"><Icon name="up" size={10} />better</div> : null}
                  </td>,
                ])}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{ marginTop: 10 }}><Legend /></div>
      </div>

      <div className="panel">
        <h2>What changed between the agents</h2>
        <details><summary>A: {runA.agent_id} system prompt</summary><pre className="prompt">{runA.agent_prompt}</pre></details>
        <details style={{ marginTop: 8 }}><summary>B: {runB.agent_id} system prompt</summary><pre className="prompt">{runB.agent_prompt}</pre></details>
      </div>
    </div>
  );
}
