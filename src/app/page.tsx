import Link from "next/link";
import { AGENTS } from "@/lib/agents";
import { evalsForRun, listRuns, listTraces, METRICS, overridesForRun } from "@/lib/db";
import { SCENARIOS } from "@/lib/scenarios";
import { buildGrid, METRIC_HOW, METRIC_LABEL, pct, runName, summarize, type GridRow } from "@/lib/view";
import { StatusBadge } from "./components";
import { startRunAction } from "./actions";

export const dynamic = "force-dynamic";

// Short names for the dashboard. The full description of each agent version is on its run page.
const SHORT: Record<string, { name: string; note: string; tools: "healthy" | "broken" }> = {
  baseline: { name: "A", note: "plain instructions", tools: "healthy" },
  verify_first: { name: "B", note: "told to double-check", tools: "healthy" },
  containment: { name: "C", note: "told to finish fast", tools: "healthy" },
  baseline_lossy: { name: "A", note: "plain instructions", tools: "broken" },
  verify_first_lossy: { name: "B", note: "told to double-check", tools: "broken" },
  containment_lossy: { name: "C", note: "told to finish fast", tools: "broken" },
};
const ORDER = ["baseline", "verify_first", "containment", "baseline_lossy", "verify_first_lossy", "containment_lossy"];

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ tab?: string; m?: string; agent?: string }> }) {
  const sp = await searchParams;
  const tab = sp.tab === "new" ? "new" : "dash";
  // "all" is the default view: a call is clean only if none of the four checks failed on it.
  const metric = (METRICS as readonly string[]).includes(sp.m ?? "") ? (sp.m as string) : "all";
  const label = (m: string) => (m === "all" ? "All checks" : METRIC_LABEL[m]);
  const BASES = ["baseline", "verify_first", "containment"];
  // ?agent=<id> opens one agent: its results with the clinic system working and broken, check by check.
  const agent = BASES.includes(sp.agent ?? "") ? (sp.agent as string) : null;
  const q = (m?: string) => { const parts = [agent ? `agent=${agent}` : "", m ? `m=${m}` : ""].filter(Boolean); return parts.length ? `/?${parts.join("&")}` : "/"; };

  // Runs still in progress are listed in a banner and kept out of the scores until they finish.
  const inProgress = listRuns().filter((r) => r.status === "running").map((r) => ({ r, n: listTraces(r.id).length }));
  const runs = listRuns()
    .filter((r) => r.status === "complete")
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
  const allRuns = runs;
  const shown = agent ? runs.filter((x) => x.r.agent_id === agent || x.r.agent_id === `${agent}_lossy`) : runs;
  const nameOf = (agentId: string, label: string) => {
    const s = SHORT[agentId];
    return s ? { title: `Agent ${s.name}`, note: s.note, tools: s.tools } : { title: label, note: "", tools: "healthy" as const };
  };
  
  // Test cases with at least one failing call on the selected metric, and which agent versions they fail on.
  // Columns of the failing-tests tables: one per agent on the dashboard (normal and broken tools together),
  // one per tool condition after clicking into an agent.
  const units = agent
    ? shown.map((x) => ({ key: x.r.id, head: SHORT[x.r.agent_id]?.tools === "broken" ? "Broken tools" : "Normal tools", xs: [x] }))
    : BASES.map((b) => ({ key: b, head: `Agent ${SHORT[b].name}`, xs: runs.filter((x) => x.r.agent_id === b || x.r.agent_id === `${b}_lossy`) })).filter((u) => u.xs.length > 0);
  const failing = SCENARIOS.map((sc) => {
    const per = units.map((u) => {
      const cells = u.xs.map((x) => x.byScenario.get(sc.id)?.cells[metric]).filter((c) => !!c);
      const trials = cells.flatMap((c) => c!.trials);
      const cell = cells.length ? { trials, pass: cells.reduce((n, c) => n + c!.pass, 0), scored: cells.reduce((n, c) => n + c!.scored, 0) } : undefined;
      const fails = trials.filter((t) => t.verdict === "fail");
      return { x: u, cell, fails };
    });
    const failedRuns = per.filter((p) => p.fails.length > 0);
    const cats = failedRuns.flatMap((p) => p.fails.map((f) => f.category)).filter(Boolean) as string[];
    const topCat = [...new Set(cats)].sort((c1, c2) => cats.filter((c) => c === c2).length - cats.filter((c) => c === c1).length)[0];
    return { sc, per, failedRuns, calls: failedRuns.reduce((n, p) => n + p.fails.length, 0), total: per.reduce((n, p) => n + (p.cell?.scored ?? 0), 0), topCat };
  }).filter((f) => f.failedRuns.length > 0).sort((f1, f2) => f2.failedRuns.length - f1.failedRuns.length || f2.calls - f1.calls);
  const everywhere = failing.filter((f) => f.failedRuns.length === units.length);
  const somewhere = failing.filter((f) => f.failedRuns.length < units.length);
  const failTable = (items: typeof failing) => (
    <div className="table-wrap"><table>
      <thead>
        <tr>
          <th>Test case</th>
          <th>{metric === "all" ? "Failed checks" : "What went wrong"}</th>
          {units.map((u) => <th key={u.key} className="center small">{u.head}</th>)}
          <th className="num">Failed calls</th>
        </tr>
      </thead>
      <tbody>
        {items.map((f) => (
          <tr key={f.sc.id}>
            <td title={f.sc.tests}><Link href={`/scenarios?tab=${f.sc.workflow}&open=${f.sc.id}#${f.sc.id}`}><strong>{f.sc.title}</strong></Link></td>
            <td>{f.topCat ? <span className="badge fail">{f.topCat.replaceAll("_", " ")}</span> : null}</td>
            {f.per.map(({ x, cell, fails }) => {
              const cls = !cell || !cell.scored ? "na" : fails.length === 0 ? "pass" : cell.pass === 0 ? "fail" : "part";
              const open = fails[0] ?? cell?.trials[0];
              const tip = cell?.scored ? `${cell.pass} of ${cell.scored} calls passed` : "not scored";
              return <td key={x.key} className="center">{open ? <Link href={`/traces/${open.traceId}`} className={`hc sm ${cls}`} title={tip} aria-label={tip} /> : <span className={`hc sm ${cls}`} />}</td>;
            })}
            <td className="num">{f.calls} of {f.total}</td>
          </tr>
        ))}
      </tbody>
    </table></div>
  );

  return (
    <div className="stack">
      <div className="spread center">
        <h1 style={{ margin: 0 }}>{tab === "new" ? "Start a run" : agent ? `Agent ${SHORT[agent].name}` : "How each agent did"}</h1>
        {tab === "new" || agent ? <Link className="btn" href="/">← Back to dashboard</Link> : <Link className="btn primary" href="/?tab=new">Start a run</Link>}
      </div>

      {tab === "dash" && inProgress.length > 0 && (
        <div className="panel">
          <strong>Running now</strong> <span className="muted small">(not counted in the scores until finished; refresh to update)</span>
          <ul className="agent-list">
            {inProgress.map(({ r, n }) => <li key={r.id}><Link href={`/runs/${r.id}`}>{runName(r.agent_id, r.label)}</Link>: {n} calls so far</li>)}
          </ul>
        </div>
      )}

      {tab === "dash" && runs.length === 0 && <div className="panel empty"><strong>No runs yet</strong><Link href="/?tab=new">Start one</Link></div>}

      {tab === "dash" && runs.length > 0 && (
        <>
          {metric !== "all" && (
            <div className="filters">
              <span>Showing one check: <strong>{label(metric)}</strong></span>
              <Link href={q()} className="pill">← All checks</Link>
            </div>
          )}

          {!agent && (
            <>
              <p className="lede">Share of calls where the agent passed {metric === "all" ? "all four checks" : `“${label(metric)}”`}. Click an agent for detail.</p>
              <div className="agents">
                {BASES.map((base) => {
                  const mine = allRuns.filter((x) => x.r.agent_id === base || x.r.agent_id === `${base}_lossy`);
                  if (!mine.length) return null;
                  const pass = mine.reduce((n, x) => n + x.summary[metric].pass, 0);
                  const scored = mine.reduce((n, x) => n + x.summary[metric].scored, 0);
                  const w = scored ? (pass / scored) * 100 : 0;
                  const info = SHORT[base];
                  return (
                    <Link key={base} href={metric !== "all" ? `/?agent=${base}&m=${metric}` : `/?agent=${base}`} className="agent big">
                      <div className="aname">Agent {info.name}</div>
                      <div className="anote">{info.note}</div>
                      <div className="apct">{pct(pass, scored)}</div>
                      <span className="bar"><span className="barpass" style={{ width: `${w}%` }} /><span className="barfail" style={{ width: `${100 - w}%` }} /></span>
                      <div className="acount">{pass} of {scored} calls{mine.length < 2 ? " · not tested with broken tools" : ""}</div>
                    </Link>
                  );
                })}
              </div>
            </>
          )}

          {agent && (
            <div className="agents">
              {shown.map((x) => {
                const sm = x.summary[metric];
                const w = sm.scored ? (sm.pass / sm.scored) * 100 : 0;
                const broken = SHORT[x.r.agent_id]?.tools === "broken";
                return (
                  <Link key={x.r.id} href={`/runs/${x.r.id}`} className="agent big">
                    <div className="aname">{broken ? "Broken tools" : "Normal tools"}</div>
                    <div className="anote">{broken ? "booking and refill errors are hidden from the agent" : "the clinic system reports errors honestly"}</div>
                    <div className="apct">{pct(sm.pass, sm.scored)}</div>
                    <span className="bar"><span className="barpass" style={{ width: `${w}%` }} /><span className="barfail" style={{ width: `${100 - w}%` }} /></span>
                    <div className="acount">{sm.pass} of {sm.scored} calls passed {metric === "all" ? "all four checks" : `“${label(metric)}”`}</div>
                  </Link>
                );
              })}
              {shown.length < 2 && <div className="agent big none"><div className="aname">Broken tools</div><div className="acount">not tested</div></div>}
            </div>
          )}

          {agent && metric === "all" && (
            <div className="panel">
              <h2>By check</h2>
              <div className="table-wrap"><table>
                <thead>
                  <tr>
                    <th>Tools</th>
                    {METRICS.map((m) => <th key={m} title={METRIC_HOW[m]?.what}><Link href={q(m)} title={`${METRIC_HOW[m]?.what} Graded by ${METRIC_HOW[m]?.by}.`}>{METRIC_LABEL[m]}</Link></th>)}
                  </tr>
                </thead>
                <tbody>
                  {shown.map(({ r, summary }) => {
                    const nm = nameOf(r.agent_id, r.label);
                    return (
                      <tr key={r.id}>
                        <td><Link href={`/runs/${r.id}`}><strong>{nm.tools === "broken" ? "Broken tools" : "Normal tools"}</strong></Link></td>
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
            </div>
          )}

          <div className="panel">
            {agent ? (
              <>
                <h2>Test cases this agent fails <span className="tabcount alert">{failing.length}</span></h2>
                {failing.length ? failTable(failing) : <p className="muted small" style={{ margin: 0 }}>None.</p>}
              </>
            ) : (
              <>
                <p className="muted small" style={{ margin: "0 0 10px" }}>Squares: green = every call passed, amber = some failed, red = all failed. Click one to open a call.</p>
                <h2>Fails for every agent <span className="tabcount alert">{everywhere.length}</span></h2>
                {everywhere.length ? failTable(everywhere) : <p className="muted small" style={{ margin: 0 }}>No test case fails on every agent.</p>}
                <h2 style={{ marginTop: 18 }}>Fails for some agents <span className="tabcount">{somewhere.length}</span></h2>
                {somewhere.length ? failTable(somewhere) : <p className="muted small" style={{ margin: 0 }}>None.</p>}
              </>
            )}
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
            <label className="field">Calls per test case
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
