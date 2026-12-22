import Link from "next/link";
import { AGENTS } from "@/lib/agents";
import { evalsForRun, listRuns, listTraces, METRICS, overridesForRun } from "@/lib/db";
import { buildGrid, fmtStamp, METRIC_LABEL, METRIC_QUESTION, pct, summarize } from "@/lib/view";
import { StatusBadge } from "./components";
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
    <div className="stack loose">
      <div>
        <h1>Evaluation runs</h1>
        <div className="sub" style={{ marginBottom: 0 }}>
          Each run plays every scenario against one agent version, several trials each, and scores the result against the final backend state.
        </div>
      </div>

      <div>
      <div className="panel tight table-wrap">
        {rows.length === 0 ? (
          <div className="empty"><strong>No runs yet</strong>Start one below, or run <code>npm run eval -- --agent baseline --trials 3</code>.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Run</th>
                <th>Agent</th>
                <th className="num">Scenarios × trials</th>
                <th>Status</th>
                {METRICS.map((m) => <th key={m} className="num" title={METRIC_QUESTION[m]}>{METRIC_LABEL[m]}</th>)}
                <th>Created</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ r, nTraces, nScenarios, summary }) => (
                <tr key={r.id}>
                  <td className="scn">
                    <Link href={`/runs/${r.id}`}><strong>{r.label}</strong></Link>
                    <div className="small muted mono trunc" title={r.id}>{r.id}</div>
                  </td>
                  <td>
                    <code>{r.agent_id}</code>
                    <div className="small muted">{r.agent_model}</div>
                  </td>
                  <td className="num nowrap">{nScenarios} × {r.trials}<div className="muted small">{nTraces} calls</div></td>
                  <td><StatusBadge status={r.status} /></td>
                  {METRICS.map((m) => (
                    <td key={m} className="num">
                      <span className="stat">{pct(summary[m].pass, summary[m].scored)}</span>
                      <div className="small muted">{summary[m].pass}/{summary[m].scored}</div>
                    </td>
                  ))}
                  <td className="small muted nowrap" title={r.created_at}>{fmtStamp(r.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div className="small muted" style={{ marginTop: 8 }}>Pass rate = passing calls ÷ scored calls. Calls where either behaviour is acceptable (n/a) are excluded. Human overrides are applied.</div>
      </div>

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
        <div className="small muted" style={{ marginTop: 12 }}>
          Runs in the background and takes a few minutes; refresh this page to see progress.
        </div>
        <ul className="agent-list">
          {AGENTS.map((a) => <li key={a.id}><code>{a.id}</code>: {a.description}</li>)}
        </ul>
      </div>
    </div>
  );
}
