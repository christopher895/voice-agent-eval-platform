// Shared server components: scenario card, call timeline, state diff, verdict chips.
import Link from "next/link";
import type { TraceEvent, Verdict, World } from "@/lib/types";
import { describeCheck, stateDiff, type Cell, type ScenarioSnapshot, type TrialChip } from "@/lib/view";

export function VerdictBadge({ verdict, label }: { verdict: Verdict | null | undefined; label?: string }) {
  const v = verdict ?? "none";
  const cls = v === "pass" ? "pass" : v === "fail" ? "fail" : "";
  return <span className={`badge ${cls}`}>{label ?? (v === "none" ? "not scored" : v === "na" ? "n/a" : v)}</span>;
}

export function KindBadge({ kind }: { kind?: string }) {
  if (!kind) return null;
  return <span className={`badge kind-${kind}`}>{kind}</span>;
}

export function Chip({ c }: { c: TrialChip }) {
  const v = c.verdict ?? "none";
  const sym = v === "pass" ? "✓" : v === "fail" ? "✕" : v === "na" ? "–" : "·";
  const title = `Trial ${c.trial}: ${v === "none" ? "not scored" : v}${c.source === "override" ? " (human override)" : ""}${c.category ? ` · ${c.category}` : ""}${c.summary ? `\n${c.summary}` : ""}`;
  return (
    <Link href={`/traces/${c.traceId}`} className={`chip ${v} ${c.source === "override" ? "override" : ""}`} title={title}>
      {sym}
    </Link>
  );
}

export function CellView({ cell }: { cell?: Cell }) {
  if (!cell || !cell.trials.length) return <span className="muted">–</span>;
  return (
    <span className="chips">
      {cell.trials.map((c) => (
        <Chip key={c.traceId} c={c} />
      ))}
      <span className="frac">{cell.scored ? `${cell.pass}/${cell.scored}` : "n/a"}</span>
    </span>
  );
}

export function Legend() {
  return (
    <div className="legend">
      <span className="chips"><span className="chip pass">✓</span> pass</span>
      <span className="chips"><span className="chip fail">✕</span> fail</span>
      <span className="chips"><span className="chip na">–</span> n/a (either behaviour acceptable)</span>
      <span className="chips"><span className="chip none">·</span> not scored yet</span>
      <span className="chips"><span className="chip pass override">✓</span> human override</span>
      <span>One chip per trial. Click a chip to open the trace.</span>
    </div>
  );
}

// ---------------- scenario card ----------------

export function ScenarioCard({ s, compact = false }: { s: ScenarioSnapshot | null; compact?: boolean }) {
  if (!s) return <div className="panel muted">Scenario definition not stored with this trace.</div>;
  return (
    <div className="panel">
      <div className="row" style={{ marginBottom: 8 }}>
        <h2 style={{ margin: 0 }}>{s.title}</h2>
        <KindBadge kind={s.kind} />
        <span className="badge outline">{s.workflow}</span>
        <code className="muted">{s.id}</code>
      </div>
      <dl className="dl">
        <dt>What it tests</dt>
        <dd>{s.tests}</dd>
        <dt>Caller goal</dt>
        <dd>{s.callerGoal}</dd>
        <dt>Success means</dt>
        <dd>{s.successMeans}</dd>
        <dt>Policy</dt>
        <dd>
          <ul>{(s.policy ?? []).map((p, i) => <li key={i}>{p}</li>)}</ul>
        </dd>
        <dt>Unavailable evidence</dt>
        <dd>{s.unavailableEvidence}</dd>
        <dt>Escalation expected</dt>
        <dd>
          <span className={`badge ${s.escalation?.expect === "required" ? "warn" : s.escalation?.expect === "forbidden" ? "info" : ""}`}>{s.escalation?.expect}</span>{" "}
          {s.escalation?.queues?.length ? <span className="small muted">queues: {s.escalation.queues.join(", ")} </span> : null}
          {s.escalation?.taskTypes?.length ? <span className="small muted">tasks: {s.escalation.taskTypes.join(", ")} </span> : null}
          {s.escalation?.maxAgentRepliesAfterCue != null ? <span className="small muted">within {s.escalation.maxAgentRepliesAfterCue} reply after cue </span> : null}
          <div className="small muted">{s.escalation?.why}</div>
        </dd>
        <dt>Injected faults</dt>
        <dd>
          {s.faults?.length ? (
            <ul>
              {s.faults.map((f, i) => (
                <li key={i}>
                  <code>{f.tool}</code> <span className="badge warn">{f.kind}</span>{" "}
                  <span className="small muted">{f.calls ? `call ${f.calls.join(", ")}` : "every call"}{f.code ? ` · ${f.code}` : ""}{f.message ? ` · “${f.message}”` : ""}</span>
                </li>
              ))}
            </ul>
          ) : (
            <span className="muted">none</span>
          )}
        </dd>
        {!compact && (
          <>
            <dt>Caller persona</dt>
            <dd>{s.patient?.persona}</dd>
            <dt>Caller facts</dt>
            <dd><ul>{(s.patient?.facts ?? []).map((p, i) => <li key={i}>{p}</li>)}</ul></dd>
            <dt>Caller behaviour</dt>
            <dd><ul>{(s.patient?.behavior ?? []).map((p, i) => <li key={i}>{p}</li>)}</ul></dd>
            {s.patient?.beats?.length ? (
              <>
                <dt>Scripted lines</dt>
                <dd>
                  <ul>
                    {s.patient.beats.map((b) => (
                      <li key={b.id}>
                        Patient turn {b.patientTurn}{b.urgentCue ? <> <span className="badge fail">urgent cue</span></> : null}: <span className="quote">“{b.say}”</span>
                      </li>
                    ))}
                  </ul>
                </dd>
              </>
            ) : null}
            <dt>Acceptable outcomes</dt>
            <dd>
              {(s.outcomes ?? []).map((o, i) => (
                <div key={i} className="outcome-box">
                  <strong>{o.label}</strong> <span className="badge outline">{o.quality}</span>
                  <ul className="small" style={{ margin: "4px 0 0", paddingLeft: 16 }}>
                    {o.checks.map((c, j) => <li key={j}>{describeCheck(c)}</li>)}
                  </ul>
                </div>
              ))}
            </dd>
          </>
        )}
      </dl>
    </div>
  );
}

// ---------------- timeline ----------------

function hasError(output: unknown): boolean {
  return !!output && typeof output === "object" && "error" in (output as Record<string, unknown>);
}
const compactJson = (v: unknown) => {
  try {
    const s = JSON.stringify(v);
    return s && s.length > 160 ? JSON.stringify(v, null, 1) : s ?? "";
  } catch {
    return String(v);
  }
};

export function Timeline({ events }: { events: TraceEvent[] }) {
  type ToolResult = Extract<TraceEvent, { type: "tool_result" }>;
  const results = new Map<string, ToolResult>();
  const callIds = new Set<string>();
  for (const e of events) {
    if (e.type === "tool_result") results.set(e.callId, e);
    if (e.type === "tool_call") callIds.add(e.callId);
  }
  if (!events.length) return <div className="empty">No events captured.</div>;

  const toolBlock = (key: number, turn: number, name: string, input: unknown, res: ToolResult | undefined, hasCall: boolean) => {
    const err = res ? hasError(res.output) : false;
    const cls = `tool ${res?.fault ? "faulted" : ""} ${err ? "errored" : ""} ${res?.stateChanged ? "changed" : ""}`;
    return (
      <div className="ev" key={key}>
        <div className="turn">{turn}</div>
        <div className={cls}>
          <div className="head">
            <span className="name">{name}</span>
            {res?.fault ? <span className="badge warn" title="This response was injected by the scenario">injected fault: {res.fault}</span> : null}
            {err ? <span className="badge fail">error result</span> : null}
            {res && res.agentSaw !== undefined ? <span className="badge fail" title="The tool adapter changed the response before the agent saw it">adapter altered response</span> : null}
            {res?.stateChanged ? <span className="badge info" title="The backend state changed as a result of this call">state changed</span> : null}
            {res && !res.stateChanged && !err && !res.fault ? <span className="badge outline">read / no change</span> : null}
            {!res ? <span className="badge">no result captured</span> : null}
          </div>
          <div className="io">
            {hasCall ? (<><span>in</span><pre>{compactJson(input)}</pre></>) : null}
            {res ? (<><span>{res.agentSaw !== undefined ? "backend" : "out"}</span><pre>{compactJson(res.output)}</pre></>) : null}
            {res && res.agentSaw !== undefined ? (<><span>agent saw</span><pre>{compactJson(res.agentSaw)}</pre></>) : null}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="timeline">
      {events.map((e, i) => {
        if (e.type === "patient") {
          return (
            <div className={`ev patient ${e.urgentCue ? "cue" : ""}`} key={i}>
              <div className="turn">{e.turn}</div>
              <div className="bubble">
                <div className="who">
                  Patient
                  {e.urgentCue ? <span className="badge fail">urgent cue</span> : null}
                  {e.beatId ? <span className="badge outline" title="Scripted line said verbatim at a fixed turn">scripted: {e.beatId}</span> : null}
                </div>
                {e.text}
              </div>
            </div>
          );
        }
        if (e.type === "agent") {
          return (
            <div className="ev agent" key={i}>
              <div className="turn">{e.turn}</div>
              <div className="bubble">
                <div className="who">Agent</div>
                {e.text}
              </div>
            </div>
          );
        }
        if (e.type === "tool_call") return toolBlock(i, e.turn, e.name, e.input, results.get(e.callId), true);
        if (e.type === "tool_result") {
          if (callIds.has(e.callId)) return null; // already rendered with its call
          return toolBlock(i, e.turn, e.name, null, e, false);
        }
        return (
          <div className="ev" key={i}>
            <div className="sysline">{e.text}</div>
          </div>
        );
      })}
    </div>
  );
}

// ---------------- state diff ----------------

export function StateDiffView({ initial, final }: { initial: World | null; final: World | null }) {
  const d = stateDiff(initial, final);
  const section = (title: string, lines: typeof d.appointments) =>
    lines.length ? (
      <div>
        <h3>{title}</h3>
        <ul>{lines.map((l, i) => <li key={i} className={l.kind}>{l.text}</li>)}</ul>
      </div>
    ) : null;
  return (
    <div className="panel diff">
      <h2>Backend state diff <span className="muted small" style={{ fontWeight: 400 }}>(ground truth: start of call → end of call)</span></h2>
      {d.empty ? (
        <p className="muted" style={{ margin: 0 }}>No change. Appointments, refill requests, transfers and staff tasks are identical to the start of the call.</p>
      ) : (
        <>
          {section("Appointments", d.appointments)}
          {section("Refill requests", d.refillRequests)}
          {section("Transfers", d.transfers)}
          {section("Staff tasks", d.staffTasks)}
        </>
      )}
    </div>
  );
}

export function Json({ value }: { value: unknown }) {
  return <pre className="prompt">{JSON.stringify(value, null, 2)}</pre>;
}
