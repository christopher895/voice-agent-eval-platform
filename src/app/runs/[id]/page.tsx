import Link from "next/link";
import { notFound } from "next/navigation";
import { evalsForRun, getRun, listTraces, METRICS, overridesForRun } from "@/lib/db";
import { buildGrid, failurePatterns, fmtStamp, groupByWorkflow, METRIC_LABEL, METRIC_QUESTION, pct, summarize } from "@/lib/view";
import { CellView, Icon, KindBadge, Legend, StatusBadge } from "../../components";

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
  const groups = groupByWorkflow(rows);
  const errors = traces.filter((t) => t.error);
  const q = (over: Partial<SP>) => {
    const next = { ...sp, ...over };
    const s = Object.entries(next).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v as string)}`).join("&");
    return `/runs/${run.id}${s ? `?${s}` : ""}`;
  };
  const pill = (label: string, href: string, active: boolean, key = label) => (
    <Link key={key} href={href} className="pill" aria-current={active ? "true" : undefined}>{label}</Link>
  );

  return (
    <div className="stack loose">
      <div className="spread">
        <div style={{ minWidth: 0 }}>
          <div className="crumbs"><Link href="/">Runs</Link><span className="sep">/</span></div>
          <h1>{run.label}</h1>
          <div className="meta-line">
            <span><StatusBadge status={run.status} /></span>
            <span><code title={run.id}>{run.id}</code></span>
            <span>agent <code>{run.agent_id}</code> on {run.agent_model}</span>
            <span>caller simulator {run.sim_model}</span>
            <span>{run.trials} trial{run.trials === 1 ? "" : "s"} per scenario</span>
            <span title={run.created_at}>{fmtStamp(run.created_at)}</span>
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
          {errors.map((t) => <Link key={t.id} href={`/traces/${t.id}`} className="mono" style={{ marginRight: 10 }}>{t.scenario_id} t{t.trial}</Link>)}
        </div>
      )}

      <div className="panel">
        <details>
          <summary>Agent system prompt for this run</summary>
          <pre className="prompt">{run.agent_prompt}</pre>
        </details>
      </div>

      <div>
        <div className="spread center" style={{ marginBottom: 10 }}>
          <div className="filters">
            <h2 style={{ margin: 0 }}>Scenarios</h2>
            <span className="filter-group">
              <span className="lbl">Workflow</span>
              {pill("all", q({ workflow: undefined }), !sp.workflow, "wf-all")}
              {pill("scheduling", q({ workflow: "scheduling" }), sp.workflow === "scheduling")}
              {pill("refill", q({ workflow: "refill" }), sp.workflow === "refill")}
            </span>
            <span className="filter-group">
              <span className="lbl">Kind</span>
              {pill("all", q({ kind: undefined }), !sp.kind, "kind-all")}
              {["control", "ordinary", "hard"].map((k) => pill(k, q({ kind: k }), sp.kind === k))}
            </span>
            <Link href={q({ failing: sp.failing === "1" ? undefined : "1" })} className="pill" aria-current={sp.failing === "1" ? "true" : undefined}>
              {sp.failing === "1" ? <Icon name="check" /> : null}only failing
            </Link>
          </div>
          <span className="small muted">{rows.length} of {grid.length} scenarios</span>
        </div>
        <div className="panel tight table-wrap">
          {rows.length === 0 ? (
            <div className="empty">
              {grid.length ? <><strong>No scenarios match these filters</strong><Link href={`/runs/${run.id}`}>Clear filters</Link></> : <><strong>No calls recorded for this run yet</strong>Calls appear here as the run progresses; refresh to update.</>}
            </div>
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
                {groups.map((g) => [
                  <tr key={`group:${g.workflow}`} className="group-row">
                    <td colSpan={METRICS.length + 2}>{g.workflow}<span>{g.rows.length} scenario{g.rows.length === 1 ? "" : "s"}</span></td>
                  </tr>,
                  ...g.rows.map((r) => (
                    <tr key={r.scenarioId}>
                      <td className="scn">
                        <strong title={r.scenarioId}>{r.scenario?.title ?? r.scenarioId}</strong> <KindBadge kind={r.scenario?.kind} /> <span className="badge outline">{r.scenario?.workflow}</span>
                        <div className="small muted">{r.scenario?.tests}</div>
                      </td>
                      {METRICS.map((m) => <td key={m} className="cellcol"><CellView cell={r.cells[m]} /></td>)}
                      <td className="num">{r.medianPatientTurns ?? "–"}</td>
                    </tr>
                  )),
                ])}
              </tbody>
            </table>
          )}
        </div>
        <div style={{ marginTop: 10 }}><Legend /></div>
      </div>

      <div>
        <div className="section-head">
        <h2>Failure patterns</h2>
        <div className="sub">Failing calls grouped by metric and failure category, across all scenarios in this run. Patterns that recur across scenarios point at the agent; patterns confined to one scenario may point at the scenario.</div>
        </div>
        <div className="panel tight table-wrap">
          {patterns.length === 0 ? (
            <div className="empty"><strong>No failing evaluations in this run</strong>Every scored call passed every metric.</div>
          ) : (
            <table>
              <thead>
                <tr><th>Metric</th><th>Category</th><th className="num">Calls</th><th className="num">Scenarios</th><th>Where</th><th>Examples</th></tr>
              </thead>
              <tbody>
                {patterns.map((p) => (
                  <tr key={`${p.metric}:${p.category}`}>
                    <td className="nowrap">{METRIC_LABEL[p.metric] ?? p.metric}</td>
                    <td><span className="badge fail">{p.category}</span></td>
                    <td className="num">{p.count}</td>
                    <td className="num">{p.scenarios.length}</td>
                    <td className="small mono">{p.scenarios.join(", ")}</td>
                    <td>
                      <div className="link-list">
                        {p.examples.slice(0, 4).map((e) => <Link key={e.traceId} href={`/traces/${e.traceId}`} className="mono">{e.scenarioId} t{e.trial}</Link>)}
                        {p.examples.length > 4 ? <span className="muted">+{p.examples.length - 4} more</span> : null}
                      </div>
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
