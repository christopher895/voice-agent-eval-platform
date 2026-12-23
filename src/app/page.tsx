import Link from "next/link";
import { AGENTS } from "@/lib/agents";
import { evalsForRun, listRuns, listTraces, METRICS, overridesForRun } from "@/lib/db";
import { buildGrid, fmtStamp, METRIC_HOW, METRIC_LABEL, METRIC_QUESTION, pct, summarize } from "@/lib/view";
import { StatusBadge, Tabs } from "./components";
import { startRunAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function RunsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const sp = await searchParams;
  const tab = sp.tab === "new" ? "new" : "runs";
  const runs = listRuns();
  const rows = runs.map((r) => {
    const traces = listTraces(r.id);
    const grid = buildGrid(traces, evalsForRun(r.id), overridesForRun(r.id));
    return { r, nTraces: traces.length, summary: summarize(grid) };
  });

  return (
    <div className="stack">
      <h1>Results</h1>
      <Tabs base="/" current={tab} tabs={[{ id: "runs", label: "Runs", count: runs.length }, { id: "new", label: "Start a run" }]} />

      {tab === "runs" && (
        <div className="panel tight table-wrap">
          {rows.length === 0 ? (
            <div className="empty"><strong>No runs yet</strong><Link href="/?tab=new">Start one</Link></div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Agent version (same model, different instructions or tool layer)</th>
                  <th className="num">Calls</th>
                  {METRICS.map((m) => <th key={m} className="num" title={METRIC_QUESTION[m]}>{METRIC_LABEL[m]}</th>)}
                </tr>
              </thead>
              <tbody>
                {rows.map(({ r, nTraces, summary }) => (
                  <tr key={r.id}>
                    <td className="scn">
                      <Link href={`/runs/${r.id}`} title={r.id}><strong>{r.label}</strong></Link>{" "}
                      {r.status !== "complete" ? <StatusBadge status={r.status} /> : null}
                      <div className="small muted" style={{ maxWidth: "70ch" }}>{AGENTS.find((x) => x.id === r.agent_id)?.description}</div>
                    </td>
                    <td className="num">{nTraces}</td>
                    {METRICS.map((m) => (
                      <td key={m} className="num" title={`${summary[m].pass} of ${summary[m].scored} calls passed`}>
                        <span className="stat">{pct(summary[m].pass, summary[m].scored)}</span>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === "runs" && rows.length > 0 && (
        <dl className="key">
          {METRICS.map((m) => [<dt key={`${m}t`}>{METRIC_LABEL[m]}</dt>, <dd key={`${m}d`}>{METRIC_HOW[m]?.what} <code>{METRIC_HOW[m]?.by}</code></dd>])}
          <dt>Each cell</dt><dd>Calls passed ÷ calls scored. Calls where the check does not apply are left out. Hover for the counts.</dd>
        </dl>
      )}

      {tab === "new" && (
        <div className="panel">
          <form className="inline" action={startRunAction}>
            <label className="field">Agent version
              <select name="agent">
                {AGENTS.map((a) => <option key={a.id} value={a.id} title={a.description}>{a.label}</option>)}
              </select>
            </label>
            <label className="field">Trials
              <input type="number" name="trials" min={1} max={5} defaultValue={3} style={{ width: 90 }} />
            </label>
            <label className="field">Name (optional)
              <input type="text" name="label" style={{ width: 280 }} />
            </label>
            <button className="primary" type="submit">Start run</button>
          </form>
          <div className="small muted" style={{ marginTop: 12 }}>Takes a few minutes. Refresh to see progress.</div>
        </div>
      )}
    </div>
  );
}
