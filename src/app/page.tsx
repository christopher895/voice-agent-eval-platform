import Link from "next/link";
import { AGENTS } from "@/lib/agents";
import { evalsForRun, listRuns, listTraces, METRICS, overridesForRun } from "@/lib/db";
import { SCENARIOS } from "@/lib/scenarios";
import { buildGrid, METRIC_HOW, METRIC_LABEL, pct, summarize, type GridRow } from "@/lib/view";
import { StatusBadge, Tabs } from "./components";
import { startRunAction } from "./actions";

export const dynamic = "force-dynamic";

// Short names for the dashboard. The full description of each agent version is on its run page.
const SHORT: Record<string, { name: string; note: string; tools: "healthy" | "broken" }> = {
  baseline: { name: "A", note: "plain instructions", tools: "healthy" },
  verify_first: { name: "B", note: "told to double-check", tools: "healthy" },
  containment: { name: "C", note: "told to finish fast", tools: "healthy" },
  baseline_lossy: { name: "A", note: "plain instructions", tools: "broken" },
  verify_first_lossy: { name: "B", note: "told to double-check", tools: "broken" },
};
const ORDER = ["baseline", "verify_first", "containment", "baseline_lossy", "verify_first_lossy"];

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ tab?: string; m?: string }> }) {
  const sp = await searchParams;
  const tab = sp.tab === "new" ? "new" : "dash";
  // "all" is the default view: a call is clean only if none of the four checks failed on it.
  const metric = (METRICS as readonly string[]).includes(sp.m ?? "") ? (sp.m as string) : "all";
  const label = (m: string) => (m === "all" ? "All checks" : METRIC_LABEL[m]);
  const how = metric === "all" ? { what: "A call counts as passed here only if none of the four checks below failed on it.", by: "combined" } : METRIC_HOW[metric];

  const runs = listRuns()
    .map((r) => {
      const traces = listTraces(r.id);
      const grid = buildGrid(traces, evalsForRun(r.id), overridesForRun(r.id));
      // Add a combined cell per test case: one entry per call, failed if any check failed on that call.
      for (const g of grid) {
        const ids = new Map<string, { trial: number; failed: string[] }>();
        for (const m of METRICS) for (const t of g.cells[m]?.trials ?? []) {
          const e = ids.get(t.traceId) ?? { trial: t.trial, failed: [] };
          if (t.verdict === "fail") e.failed.push(METRIC_LABEL[m]);
          ids.set(t.traceId, e);
        }
        const trials = [...ids.entries()].sort((a, b) => a[1].trial - b[1].trial).map(([traceId, e]) => ({
          traceId, trial: e.trial, verdict: (e.failed.length ? "fail" : "pass") as "fail" | "pass", source: "auto" as const,
          category: e.failed.length ? e.failed.join(" + ") : null, summary: null,
        }));
        g.cells.all = { trials, pass: trials.filter((t) => t.verdict === "pass").length, scored: trials.length };
      }
      return { r, n: traces.length, grid, summary: summarize(grid, [...METRICS, "all"]), byScenario: new Map<string, GridRow>(grid.map((g) => [g.scenarioId, g])) };
    })
    .sort((a, b) => {
      const ia = ORDER.indexOf(a.r.agent_id), ib = ORDER.indexOf(b.r.agent_id);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.r.created_at.localeCompare(b.r.created_at);
    });
  const totalCalls = runs.reduce((n, x) => n + x.n, 0);
  const nameOf = (agentId: string, label: string) => {
    const s = SHORT[agentId];
    return s ? { title: `Agent ${s.name}`, note: s.note, tools: s.tools } : { title: label, note: "", tools: "healthy" as const };
  };
  const groups = (["healthy", "broken"] as const).map((tools) => ({ tools, items: runs.filter((x) => nameOf(x.r.agent_id, x.r.label).tools === tools) })).filter((g) => g.items.length);
  const scenarios = ["scheduling", "refill"].map((w) => ({ w, items: SCENARIOS.filter((s) => s.workflow === w) }));

  // Test cases with at least one failing call on the selected metric, and which agent versions they fail on.
  const failing = SCENARIOS.map((sc) => {
    const per = runs.map((x) => {
      const cell = x.byScenario.get(sc.id)?.cells[metric];
      const fails = cell ? cell.trials.filter((t) => t.verdict === "fail") : [];
      return { x, cell, fails };
    });
    const failedRuns = per.filter((p) => p.fails.length > 0);
    const cats = failedRuns.flatMap((p) => p.fails.map((f) => f.category)).filter(Boolean) as string[];
    const topCat = [...new Set(cats)].sort((c1, c2) => cats.filter((c) => c === c2).length - cats.filter((c) => c === c1).length)[0];
    return { sc, per, failedRuns, calls: failedRuns.reduce((n, p) => n + p.fails.length, 0), topCat };
  }).filter((f) => f.failedRuns.length > 0).sort((f1, f2) => f2.failedRuns.length - f1.failedRuns.length || f2.calls - f1.calls);
  const everywhere = failing.filter((f) => f.failedRuns.length === runs.length);
  const somewhere = failing.filter((f) => f.failedRuns.length < runs.length);
  const failTable = (items: typeof failing) => (
    <div className="table-wrap"><table>
      <thead>
        <tr>
          <th>Test case</th>
          <th>What went wrong</th>
          {runs.map(({ r }) => { const nm = nameOf(r.agent_id, r.label); return <th key={r.id} className="center small">{nm.title.replace("Agent ", "")}{nm.tools === "broken" ? " broken" : ""}</th>; })}
          <th className="num">Failed calls</th>
        </tr>
      </thead>
      <tbody>
        {items.map((f) => (
          <tr key={f.sc.id}>
            <td title={f.sc.tests}><strong>{f.sc.title}</strong><div className="small muted">{f.sc.successMeans}</div></td>
            <td>{f.topCat ? <span className="badge fail">{f.topCat.replaceAll("_", " ")}</span> : null}</td>
            {f.per.map(({ x, cell, fails }) => {
              const cls = !cell || !cell.scored ? "na" : fails.length === 0 ? "pass" : cell.pass === 0 ? "fail" : "part";
              const open = fails[0] ?? cell?.trials[0];
              const tip = cell?.scored ? `${cell.pass} of ${cell.scored} calls passed` : "not scored";
              return <td key={x.r.id} className="center">{open ? <Link href={`/traces/${open.traceId}`} className={`hc sm ${cls}`} title={tip} aria-label={tip} /> : <span className={`hc sm ${cls}`} />}</td>;
            })}
            <td className="num">{f.calls}</td>
          </tr>
        ))}
      </tbody>
    </table></div>
  );

  return (
    <div className="stack">
      <div className="spread center">
        <h1 style={{ margin: 0 }}>Dashboard</h1>
        <div className="tiles">
          <Link href="/scenarios" className="tile"><strong>{SCENARIOS.length}</strong>test cases</Link>
          <span className="tile"><strong>{runs.length}</strong>agent versions</span>
          <span className="tile"><strong>{totalCalls}</strong>calls graded</span>
        </div>
      </div>
      <Tabs base="/" current={tab} tabs={[{ id: "dash", label: "Results" }, { id: "new", label: "Start a run" }]} />

      {tab === "dash" && runs.length === 0 && <div className="panel empty"><strong>No runs yet</strong><Link href="/?tab=new">Start one</Link></div>}

      {tab === "dash" && runs.length > 0 && (
        <>
          <div className="filters">
            <span className="small muted">Show:</span>
            {["all", ...METRICS].map((m) => (
              <Link key={m} href={m === "all" ? "/" : `/?m=${m}`} className="pill" aria-current={m === metric ? "true" : undefined} scroll={false}>{label(m)}</Link>
            ))}
            <span className="small muted">{how?.what} <code>{how?.by}</code></span>
          </div>

          <div className="panel">
            <h2>{metric === "all" ? "Calls with no failed check" : `${label(metric)}: calls passed`}, by agent version</h2>
            <div className="bars">
              {groups.map((g) => [
                <div key={g.tools} className="bargroup">{g.tools === "healthy" ? "Clinic system working normally" : "Clinic system broken on purpose (replies only \"ok\")"}</div>,
                ...g.items.map(({ r, summary }) => {
                  const s = summary[metric];
                  const nm = nameOf(r.agent_id, r.label);
                  const passW = s.scored ? (s.pass / s.scored) * 100 : 0;
                  return (
                    <Link key={r.id} href={`/runs/${r.id}`} className="barrow" title={AGENTS.find((a) => a.id === r.agent_id)?.description}>
                      <span className="barname"><strong>{nm.title}</strong> <span className="muted">{nm.note}</span> {r.status !== "complete" ? <StatusBadge status={r.status} /> : null}</span>
                      <span className="bar" role="img" aria-label={`${s.pass} of ${s.scored} passed`}>
                        <span className="barpass" style={{ width: `${passW}%` }} />
                        <span className="barfail" style={{ width: `${100 - passW}%` }} />
                      </span>
                      <span className="barval"><strong>{pct(s.pass, s.scored)}</strong> <span className="muted">{s.pass}/{s.scored}</span></span>
                    </Link>
                  );
                }),
              ])}
            </div>
            <div className="legend" style={{ marginTop: 10 }}>
              <span className="chips"><span className="sw pass" /> passed</span>
              <span className="chips"><span className="sw fail" /> failed</span>
              <span>Click a row to open that agent version.</span>
            </div>
          </div>

          {metric === "all" && (
            <div className="panel">
              <h2>The four checks, side by side</h2>
              <div className="table-wrap"><table>
                <thead>
                  <tr>
                    <th>Agent version</th>
                    {METRICS.map((m) => <th key={m} title={METRIC_HOW[m]?.what}><Link href={`/?m=${m}`}>{METRIC_LABEL[m]}</Link><div className="small muted" style={{ fontWeight: 400 }}>{METRIC_HOW[m]?.by.replace(/,.*/, "")}</div></th>)}
                  </tr>
                </thead>
                <tbody>
                  {runs.map(({ r, summary }) => {
                    const nm = nameOf(r.agent_id, r.label);
                    return (
                      <tr key={r.id}>
                        <td><Link href={`/runs/${r.id}`}><strong>{nm.title}</strong></Link> <span className="muted small">{nm.tools === "broken" ? "broken tools" : nm.note}</span></td>
                        {METRICS.map((m) => {
                          const sm = summary[m];
                          const w = sm.scored ? (sm.pass / sm.scored) * 100 : 0;
                          return (
                            <td key={m}>
                              <div className="mini">
                                <span className="bar"><span className="barpass" style={{ width: `${w}%` }} /><span className="barfail" style={{ width: `${100 - w}%` }} /></span>
                                <span className="barval"><strong>{pct(sm.pass, sm.scored)}</strong> <span className="muted">{sm.pass}/{sm.scored}</span></span>
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table></div>
              <div className="small muted" style={{ marginTop: 8 }}>Each check is scored separately. Totals differ because a check is skipped on calls where it does not apply.</div>
            </div>
          )}

          <div className="panel">
            <h2>Fails on every agent version <span className="tabcount alert">{everywhere.length}</span></h2>
            {everywhere.length ? failTable(everywhere) : <p className="muted small" style={{ margin: 0 }}>No test case fails on every agent version.</p>}
            <h2 style={{ marginTop: 18 }}>Fails on some agent versions <span className="tabcount">{somewhere.length}</span></h2>
            {somewhere.length ? failTable(somewhere) : <p className="muted small" style={{ margin: 0 }}>None.</p>}
            <div className="small muted" style={{ marginTop: 8 }}>Click a square to open a failing call for that agent version.</div>
          </div>

          <div className="panel">
            <h2>{label(metric)}: every test case, every agent version</h2>
            <div className="table-wrap">
              <table className="heat">
                <thead>
                  <tr>
                    <th></th>
                    {scenarios.map(({ w, items }) => <th key={w} colSpan={items.length} className="heatgroup">{w === "refill" ? "Refills" : "Scheduling"} ({items.length})</th>)}
                  </tr>
                </thead>
                <tbody>
                  {runs.map(({ r, byScenario }) => {
                    const nm = nameOf(r.agent_id, r.label);
                    return (
                      <tr key={r.id}>
                        <th className="heatname"><Link href={`/runs/${r.id}`}>{nm.title}{nm.tools === "broken" ? ", broken tools" : ""}</Link></th>
                        {scenarios.flatMap(({ w, items }) =>
                          items.map((s, i) => {
                            const cell = byScenario.get(s.id)?.cells[metric];
                            const cls = !cell || !cell.scored ? "na" : cell.pass === cell.scored ? "pass" : cell.pass === 0 ? "fail" : "part";
                            const first = cell?.trials.find((t) => t.verdict === "fail") ?? cell?.trials[0];
                            const tip = `${s.title}\n${cell?.scored ? `${cell.pass} of ${cell.scored} calls passed` : "not scored for this check"}`;
                            return (
                              <td key={s.id} className={i === 0 && w === "refill" ? "gap" : ""}>
                                {first ? <Link href={`/traces/${first.traceId}`} className={`hc ${cls}`} title={tip} aria-label={tip} /> : <span className={`hc ${cls}`} title={tip} />}
                              </td>
                            );
                          }),
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="legend" style={{ marginTop: 10 }}>
              <span className="chips"><span className="sw pass" /> passed 3 of 3</span>
              <span className="chips"><span className="sw part" /> passed some</span>
              <span className="chips"><span className="sw fail" /> failed 3 of 3</span>
              <span className="chips"><span className="sw na" /> not scored</span>
              <span>One square per test case. Hover for its name, click to open a call.</span>
            </div>
          </div>
        </>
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
