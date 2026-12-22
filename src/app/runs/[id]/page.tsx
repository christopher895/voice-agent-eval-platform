import Link from "next/link";
import { notFound } from "next/navigation";
import { evalsForRun, getRun, listTraces, METRICS, overridesForRun } from "@/lib/db";
import { buildGrid, failurePatterns, METRIC_LABEL, METRIC_QUESTION, pct, summarize } from "@/lib/view";
import { CellView, KindBadge, Legend } from "../../components";

export const dynamic = "force-dynamic";

type SP = { workflow?: string; kind?: string; failing?: string };

export default async function RunPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const { id } = await params;
  const sp = await searchParams;
  const run = getRun(decodeURIComponent(id));
  if (!run) notFound();
  const traces = listTraces(run.id);
  const grid = buildGrid(traces, evalsForRun(run.id), overridesForRun(run.id));
  const summary = summarize(grid);
  const patterns = failurePatterns(grid);

  const rows = grid.filter(
    (r) =>
      (!sp.workflow || r.scenario?.workflow === sp.workflow) &&
      (!sp.kind || r.scenario?.kind === sp.kind) &&
      (sp.failing !== "1" || r.anyFail),
  );
  const errors = traces.filter((t) => t.error);
  const q = (over: Partial<SP>) => {
    const next = { ...sp, ...over };
    const s = Object.entries(next).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v as string)}`).join("&");
    return `/runs/${run.id}${s ? `?${s}` : ""}`;
  };
  const pill = (label: string, href: string, active: boolean, key = label) => (
    <Link key={key} href={href} className="badge" style={active ? { background: "#101828", color: "#fff" } : undefined}>{label}</Link>
  );

  return (
    <div className="stack">
      <div className="spread">
        <div>
          <div className="small muted"><Link href="/">Runs</Link> /</div>
          <h1>{run.label}</h1>
          <div className="sub" style={{ marginBottom: 0 }}>
            <code>{run.id}</code> · agent <code>{run.agent_id}</code> on {run.agent_model} · caller simulator {run.sim_model} · {run.trials} trial{run.trials === 1 ? "" : "s"} per scenario ·{" "}
            <span className={`badge ${run.status === "complete" ? "pass" : run.status === "failed" ? "fail" : "warn"}`}>{run.status}</span>
          </div>
        </div>
        <Link className="btn" href={`/label?run=${run.id}`}>Label this run (blind)</Link>
      </div>

      <div className="kpis">
        {METRICS.map((m) => (
          <div className="kpi" key={m} title={METRIC_QUESTION[m]}>
            <div className="label">{METRIC_LABEL[m]}</div>
            <div className="value">{pct(summary[m].pass, summary[m].scored)}<small>{summary[m].pass}/{summary[m].scored} calls</small></div>
            <div className="small muted">{METRIC_QUESTION[m]}</div>
          </div>
        ))}
      </div>

      {errors.length > 0 && (
        <div className="callout">
          {errors.length} call{errors.length === 1 ? "" : "s"} ended with a harness error and should be read as infrastructure failures, not agent failures:{" "}
          {errors.map((t) => <Link key={t.id} href={`/traces/${t.id}`} style={{ marginRight: 8 }}>{t.scenario_id} t{t.trial}</Link>)}
        </div>
      )}

      <div className="panel">
        <details>
          <summary>Agent system prompt for this run</summary>
          <pre className="prompt">{run.agent_prompt}</pre>
        </details>
      </div>

      <div>
        <div className="spread" style={{ marginBottom: 8 }}>
          <div className="row">
            <span className="small muted">Workflow</span>
            {pill("all", q({ workflow: undefined }), !sp.workflow, "wf-all")}
            {pill("scheduling", q({ workflow: "scheduling" }), sp.workflow === "scheduling")}
            {pill("refill", q({ workflow: "refill" }), sp.workflow === "refill")}
            <span className="small muted" style={{ marginLeft: 10 }}>Kind</span>
            {pill("all", q({ kind: undefined }), !sp.kind, "kind-all")}
            {["control", "ordinary", "hard"].map((k) => pill(k, q({ kind: k }), sp.kind === k))}
            <span style={{ marginLeft: 10 }}>{pill(sp.failing === "1" ? "✓ only failing" : "only failing", q({ failing: sp.failing === "1" ? undefined : "1" }), sp.failing === "1")}</span>
          </div>
          <span className="small muted">{rows.length} of {grid.length} scenarios</span>
        </div>
        <div className="panel tight">
          {rows.length === 0 ? (
            <div className="empty">{grid.length ? "No scenarios match these filters." : "No calls recorded for this run yet."}</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Scenario</th>
                  {METRICS.map((m) => <th key={m} title={METRIC_QUESTION[m]}>{METRIC_LABEL[m]}</th>)}
                  <th className="num" title="Median patient turns across trials">Patient turns</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.scenarioId}>
                    <td>
                      <strong>{r.scenario?.title ?? r.scenarioId}</strong> <KindBadge kind={r.scenario?.kind} /> <span className="badge outline">{r.scenario?.workflow}</span>
                      <div className="small muted">{r.scenario?.tests}</div>
                    </td>
                    {METRICS.map((m) => <td key={m} style={{ whiteSpace: "nowrap" }}><CellView cell={r.cells[m]} /></td>)}
                    <td className="num">{r.medianPatientTurns ?? "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div style={{ marginTop: 8 }}><Legend /></div>
      </div>

      <div>
        <h2>Failure patterns</h2>
        <div className="sub">Failing calls grouped by metric and failure category, across all scenarios in this run. Patterns that recur across scenarios point at the agent; patterns confined to one scenario may point at the scenario.</div>
        <div className="panel tight">
          {patterns.length === 0 ? (
            <div className="empty">No failing evaluations in this run.</div>
          ) : (
            <table>
              <thead>
                <tr><th>Metric</th><th>Category</th><th className="num">Calls</th><th className="num">Scenarios</th><th>Where</th><th>Examples</th></tr>
              </thead>
              <tbody>
                {patterns.map((p) => (
                  <tr key={`${p.metric}:${p.category}`}>
                    <td>{METRIC_LABEL[p.metric] ?? p.metric}</td>
                    <td><span className="badge fail">{p.category}</span></td>
                    <td className="num">{p.count}</td>
                    <td className="num">{p.scenarios.length}</td>
                    <td className="small">{p.scenarios.join(", ")}</td>
                    <td className="small">
                      {p.examples.slice(0, 4).map((e) => <Link key={e.traceId} href={`/traces/${e.traceId}`} style={{ marginRight: 8 }}>{e.scenarioId} t{e.trial}</Link>)}
                      {p.examples.length > 4 ? <span className="muted">+{p.examples.length - 4} more</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
