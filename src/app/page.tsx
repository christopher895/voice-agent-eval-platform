import Link from "next/link";
import { AGENTS } from "@/lib/agents";
import { evalsForRun, listRuns, listTraces, METRICS, overridesForRun } from "@/lib/db";
import { buildGrid, METRIC_LABEL, pct, summarize } from "@/lib/view";
import { startRunAction } from "./actions";

export const dynamic = "force-dynamic";

export default function RunsPage() {
  const runs = listRuns();
  const hasKey = true; // model access is via the Claude Agent SDK: a Claude Code login or ANTHROPIC_API_KEY
  const rows = runs.map((r) => {
    const traces = listTraces(r.id);
    const grid = buildGrid(traces, evalsForRun(r.id), overridesForRun(r.id));
    return { r, nTraces: traces.length, nScenarios: grid.length, summary: summarize(grid) };
  });

  return (
    <div className="stack">
      <div>
        <h1>Evaluation runs</h1>
        <div className="sub">
          Each run plays every scenario against one agent version, several trials each, and scores the result against the final backend state.
        </div>
      </div>

      <div className="panel tight">
        {rows.length === 0 ? (
          <div className="empty">No runs yet. Start one below, or run <code>npm run eval -- --agent baseline --trials 3</code>.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Run</th>
                <th>Agent</th>
                <th className="num">Scenarios × trials</th>
                <th>Status</th>
                {METRICS.map((m) => <th key={m} className="num">{METRIC_LABEL[m]}</th>)}
                <th>Created</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ r, nTraces, nScenarios, summary }) => (
                <tr key={r.id}>
                  <td>
                    <Link href={`/runs/${r.id}`}><strong>{r.label}</strong></Link>
                    <div className="small muted mono">{r.id}</div>
                  </td>
                  <td>
                    <code>{r.agent_id}</code>
                    <div className="small muted">{r.agent_model}</div>
                  </td>
                  <td className="num">{nScenarios} × {r.trials} <span className="muted small">({nTraces} calls)</span></td>
                  <td><span className={`badge ${r.status === "complete" ? "pass" : r.status === "failed" ? "fail" : "warn"}`}>{r.status}</span></td>
                  {METRICS.map((m) => (
                    <td key={m} className="num">
                      <strong>{pct(summary[m].pass, summary[m].scored)}</strong>
                      <div className="small muted">{summary[m].pass}/{summary[m].scored}</div>
                    </td>
                  ))}
                  <td className="small muted">{r.created_at.replace("T", " ").slice(0, 16)} UTC</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div className="small muted">Pass rate = passing calls ÷ scored calls. Calls where either behaviour is acceptable (n/a) are excluded. Human overrides are applied.</div>

      {rows.length >= 2 && (
        <div className="panel">
          <h2>Compare two runs</h2>
          <form className="inline" action="/compare" method="get">
            <label className="field">A (before)
              <select name="a" defaultValue={runs[1]?.id}>{runs.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</select>
            </label>
            <label className="field">B (after)
              <select name="b" defaultValue={runs[0]?.id}>{runs.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</select>
            </label>
            <button className="primary" type="submit">Compare</button>
          </form>
        </div>
      )}

      <div className="panel">
        <h2>New run</h2>
        {!hasKey && (
          <p className="callout">
            No <code>ANTHROPIC_API_KEY</code> is set, so new runs are disabled. Saved runs above are still fully browsable.
          </p>
        )}
        <form className="inline" action={startRunAction}>
          <label className="field">Agent version
            <select name="agent" disabled={!hasKey}>
              {AGENTS.map((a) => <option key={a.id} value={a.id}>{a.label} ({a.id})</option>)}
            </select>
          </label>
          <label className="field">Trials per scenario
            <input type="number" name="trials" min={1} max={5} defaultValue={3} style={{ width: 90 }} disabled={!hasKey} />
          </label>
          <label className="field">Label (optional)
            <input type="text" name="label" placeholder="e.g. baseline after prompt fix" style={{ width: 280 }} disabled={!hasKey} />
          </label>
          <button className="primary" type="submit" disabled={!hasKey}>Start run</button>
        </form>
        <div className="small muted" style={{ marginTop: 8 }}>
          Runs in the background and takes a few minutes; refresh this page to see progress.
        </div>
        <ul className="small muted" style={{ margin: "8px 0 0", paddingLeft: 16 }}>
          {AGENTS.map((a) => <li key={a.id}><code>{a.id}</code>: {a.description}</li>)}
        </ul>
      </div>
    </div>
  );
}
