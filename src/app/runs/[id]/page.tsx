import Link from "next/link";
import { notFound } from "next/navigation";
import { AGENTS } from "@/lib/agents";
import { evalsForRun, getRun, listTraces, METRICS, overridesForRun } from "@/lib/db";
import { buildGrid, failurePatterns, fmtStamp, groupByWorkflow, METRIC_HOW, METRIC_LABEL, METRIC_QUESTION, pct, summarize } from "@/lib/view";
import { CellView, Icon, KindBadge, Legend, StatusBadge, Tabs } from "../../components";

export const dynamic = "force-dynamic";

type SP = { kind?: string; failing?: string; tab?: string };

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
  const tab = sp.tab === "failures" || sp.tab === "prompt" ? sp.tab : "scenarios";
  const failingScenarios = grid.filter((r) => r.anyFail).length;
  const pill = (label: string, href: string, active: boolean, key = label) => (
    <Link key={key} href={href} className="pill" aria-current={active ? "true" : undefined}>{label}</Link>
  );

  return (
    <div className="stack">
      <div>
        <div className="crumbs"><Link href="/">Dashboard</Link><span className="sep">/</span></div>
        <h1>{run.label} {run.status !== "complete" ? <StatusBadge status={run.status} /> : null}</h1>
        <div className="small" style={{ maxWidth: "90ch", margin: "2px 0 6px" }}>{AGENTS.find((x) => x.id === run.agent_id)?.description}</div>
        <div className="meta-line">
          <span title={run.id}>{traces.length} calls</span>
          <span>{grid.length} test cases × {run.trials} calls each</span>
          <span>agent model <code>{run.agent_model}</code></span>
          <span title={run.created_at}>{fmtStamp(run.created_at)}</span>
        </div>
      </div>

      <div className="kpis">
        {METRICS.map((m) => (
          <div className="kpi" key={m} title={METRIC_QUESTION[m]}>
            <div className="label">{METRIC_LABEL[m]}</div>
            <div className="value">{pct(summary[m].pass, summary[m].scored)}<small>{summary[m].pass}/{summary[m].scored}</small></div>
            <div className="how">{METRIC_HOW[m]?.what} <code>{METRIC_HOW[m]?.by}</code></div>
          </div>
        ))}
      </div>

      {errors.length > 0 && (
        <div className="callout">
          {errors.length} call{errors.length === 1 ? "" : "s"} crashed and {errors.length === 1 ? "was" : "were"} not scored:{" "}
          {errors.map((t) => <Link key={t.id} href={`/traces/${t.id}`} className="mono" style={{ marginRight: 10 }}>{t.scenario_id} t{t.trial}</Link>)}
        </div>
      )}

      <Tabs
        base={`/runs/${run.id}`}
        current={tab}
        tabs={[
          { id: "scenarios", label: "Test cases", count: grid.length },
          { id: "failures", label: "What went wrong", count: failingScenarios, alert: failingScenarios > 0 },
          { id: "prompt", label: "Agent instructions" },
        ]}
      />

      {tab === "prompt" && <div className="panel"><pre className="prompt">{run.agent_prompt}</pre></div>}

      {tab === "scenarios" && (
        <div>
          <div className="spread center" style={{ marginBottom: 10 }}>
            <div className="filters">
              {pill("all", q({ kind: undefined }), !sp.kind, "kind-all")}
              {["control", "ordinary", "hard"].map((k) => pill(k, q({ kind: k }), sp.kind === k))}
              <Link href={q({ failing: sp.failing === "1" ? undefined : "1" })} className="pill" aria-current={sp.failing === "1" ? "true" : undefined}>
                {sp.failing === "1" ? <Icon name="check" /> : null}only failing
              </Link>
            </div>
            <Legend />
          </div>
          <div className="panel tight table-wrap">
            {rows.length === 0 ? (
              <div className="empty"><strong>Nothing matches</strong><Link href={`/runs/${run.id}`}>Clear filters</Link></div>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Test case</th>
                    {METRICS.map((m) => <th key={m} title={METRIC_QUESTION[m]}>{METRIC_LABEL[m]}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {groups.map((g) => [
                    <tr key={`group:${g.workflow}`} className="group-row">
                      <td colSpan={METRICS.length + 1}>{g.workflow}<span>{g.rows.length}</span></td>
                    </tr>,
                    ...g.rows.map((r) => (
                      <tr key={r.scenarioId}>
                        <td className="scn" title={r.scenario?.tests}>
                          <Link href={`/scenarios?tab=${r.scenario?.workflow ?? "scheduling"}&open=${r.scenarioId}#${r.scenarioId}`}><strong>{r.scenario?.title ?? r.scenarioId}</strong></Link> <KindBadge kind={r.scenario?.kind} />
                        </td>
                        {METRICS.map((m) => <td key={m} className="cellcol"><CellView cell={r.cells[m]} /></td>)}
                      </tr>
                    )),
                  ])}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {tab === "failures" && (
        <div className="panel tight table-wrap">
          {patterns.length === 0 ? (
            <div className="empty"><strong>Nothing failed</strong></div>
          ) : (
            <table>
              <thead>
                <tr><th>Check</th><th>What went wrong</th><th className="num">Calls</th><th>Open a call</th></tr>
              </thead>
              <tbody>
                {patterns.map((p) => (
                  <tr key={`${p.metric}:${p.category}`}>
                    <td className="nowrap">{METRIC_LABEL[p.metric] ?? p.metric}</td>
                    <td><span className="badge fail">{p.category.replaceAll("_", " ")}</span></td>
                    <td className="num">{p.count}</td>
                    <td>
                      <div className="link-list">
                        {p.examples.slice(0, 4).map((e) => <Link key={e.traceId} href={`/traces/${e.traceId}`} className="mono">{e.scenarioId} t{e.trial}</Link>)}
                        {p.examples.length > 4 ? <span className="muted">+{p.examples.length - 4}</span> : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
