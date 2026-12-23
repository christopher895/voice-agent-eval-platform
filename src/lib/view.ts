// Pure aggregation helpers for the UI. No database access here: everything takes rows and returns plain data,
// so it can be unit-tested without SQLite.
import { effectiveVerdict, METRICS, type EvalRow, type LabelRow, type OverrideRow, type TraceRow } from "./db";
import { SCENARIOS } from "./scenarios";
import type { Check, Scenario, Verdict, World } from "./types";

export type ScenarioSnapshot = Omit<Scenario, "setup">;

export function safeParse<T>(json: string | null | undefined, fallback: T): T {
  if (!json) return fallback;
  try {
    return JSON.parse(json) as T;
  } catch {
    return fallback;
  }
}

export function groupBy<T>(items: T[], key: (t: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const it of items) {
    const k = key(it);
    const arr = m.get(k);
    if (arr) arr.push(it);
    else m.set(k, [it]);
  }
  return m;
}

export function median(nums: number[]): number | null {
  if (!nums.length) return null;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function pct(pass: number, scored: number): string {
  if (!scored) return "–";
  return `${Math.round((pass / scored) * 100)}%`;
}

// ---------------- per-trial cells ----------------

export type TrialChip = {
  traceId: string;
  trial: number;
  verdict: Verdict | null;
  source: "override" | "auto" | "none";
  category: string | null;
  summary: string | null;
};
export type Cell = { trials: TrialChip[]; pass: number; scored: number };
export type GridRow = {
  scenarioId: string;
  scenario: ScenarioSnapshot | null;
  cells: Record<string, Cell>;
  medianPatientTurns: number | null;
  anyFail: boolean;
};
export type MetricSummary = Record<string, { pass: number; scored: number; fail: number }>;

function chipFor(trace: TraceRow, metric: string, evals: EvalRow[], overrides: OverrideRow[]): TrialChip {
  const ev = effectiveVerdict(metric, evals, overrides);
  return {
    traceId: trace.id,
    trial: trace.trial,
    verdict: ev.verdict,
    source: ev.source,
    category: ev.source === "override" ? "human_override" : ev.row?.category ?? null,
    summary: ev.row?.summary ?? null,
  };
}

export function buildGrid(traces: TraceRow[], evals: EvalRow[], overrides: OverrideRow[], metrics: readonly string[] = METRICS): GridRow[] {
  const evalsByTrace = groupBy(evals, (e) => e.trace_id);
  const ovByTrace = groupBy(overrides, (o) => o.trace_id);
  const byScenario = groupBy(traces, (t) => t.scenario_id);
  const rows: GridRow[] = [];
  for (const [scenarioId, ts] of byScenario) {
    const sorted = [...ts].sort((a, b) => a.trial - b.trial);
    const cells: Record<string, Cell> = {};
    let anyFail = false;
    for (const metric of metrics) {
      const trials = sorted.map((t) => chipFor(t, metric, evalsByTrace.get(t.id) ?? [], ovByTrace.get(t.id) ?? []));
      const pass = trials.filter((c) => c.verdict === "pass").length;
      const fail = trials.filter((c) => c.verdict === "fail").length;
      if (fail) anyFail = true;
      cells[metric] = { trials, pass, scored: pass + fail };
    }
    const turns: number[] = [];
    for (const t of sorted) {
      const effort = (evalsByTrace.get(t.id) ?? []).find((e) => e.metric === "effort");
      const d = safeParse<{ patientTurns?: number } | null>(effort?.details_json, null);
      if (d && typeof d.patientTurns === "number") turns.push(d.patientTurns);
    }
    rows.push({
      scenarioId,
      scenario: safeParse<ScenarioSnapshot | null>(sorted[0]?.scenario_json, null),
      cells,
      medianPatientTurns: median(turns),
      anyFail,
    });
  }
  return rows;
}

export function summarize(rows: GridRow[], metrics: readonly string[] = METRICS): MetricSummary {
  const out: MetricSummary = {};
  for (const m of metrics) {
    let pass = 0;
    let scored = 0;
    for (const r of rows) {
      pass += r.cells[m]?.pass ?? 0;
      scored += r.cells[m]?.scored ?? 0;
    }
    out[m] = { pass, scored, fail: scored - pass };
  }
  return out;
}

// ---------------- failure patterns ----------------

export type FailurePattern = { metric: string; category: string; count: number; scenarios: string[]; examples: { traceId: string; scenarioId: string; trial: number }[] };

export function failurePatterns(rows: GridRow[], metrics: readonly string[] = METRICS): FailurePattern[] {
  const m = new Map<string, FailurePattern>();
  for (const r of rows) {
    for (const metric of metrics) {
      for (const c of r.cells[metric]?.trials ?? []) {
        if (c.verdict !== "fail") continue;
        const category = c.category ?? "uncategorized";
        const key = `${metric}::${category}`;
        let p = m.get(key);
        if (!p) {
          p = { metric, category, count: 0, scenarios: [], examples: [] };
          m.set(key, p);
        }
        p.count += 1;
        if (!p.scenarios.includes(r.scenarioId)) p.scenarios.push(r.scenarioId);
        p.examples.push({ traceId: c.traceId, scenarioId: r.scenarioId, trial: c.trial });
      }
    }
  }
  return [...m.values()].sort((a, b) => b.count - a.count || a.metric.localeCompare(b.metric));
}

// ---------------- compare ----------------

export type CompareTag = "improved" | "regressed" | "mixed" | "same" | "only_a" | "only_b";
export type CompareRow = {
  scenarioId: string;
  scenario: ScenarioSnapshot | null;
  a: GridRow | null;
  b: GridRow | null;
  perMetric: Record<string, "up" | "down" | "same" | "na">;
  tag: CompareTag;
};

const frac = (c: Cell | undefined) => (c && c.scored ? c.pass / c.scored : null);

export function compareGrids(a: GridRow[], b: GridRow[], metrics: readonly string[] = METRICS): CompareRow[] {
  const aBy = new Map(a.map((r) => [r.scenarioId, r]));
  const bBy = new Map(b.map((r) => [r.scenarioId, r]));
  const ids = [...new Set([...aBy.keys(), ...bBy.keys()])];
  const rows: CompareRow[] = ids.map((id) => {
    const ra = aBy.get(id) ?? null;
    const rb = bBy.get(id) ?? null;
    const perMetric: CompareRow["perMetric"] = {};
    let up = 0;
    let down = 0;
    for (const m of metrics) {
      const fa = frac(ra?.cells[m]);
      const fb = frac(rb?.cells[m]);
      if (fa === null || fb === null) perMetric[m] = "na";
      else if (fb > fa) (perMetric[m] = "up"), up++;
      else if (fb < fa) (perMetric[m] = "down"), down++;
      else perMetric[m] = "same";
    }
    let tag: CompareTag = "same";
    if (!ra) tag = "only_b";
    else if (!rb) tag = "only_a";
    else if (up && down) tag = "mixed";
    else if (down) tag = "regressed";
    else if (up) tag = "improved";
    return { scenarioId: id, scenario: ra?.scenario ?? rb?.scenario ?? null, a: ra, b: rb, perMetric, tag };
  });
  const order: Record<CompareTag, number> = { regressed: 0, mixed: 1, improved: 2, same: 3, only_a: 4, only_b: 5 };
  return rows.sort((x, y) => order[x.tag] - order[y.tag] || x.scenarioId.localeCompare(y.scenarioId));
}

// ---------------- calibration ----------------

export type Confusion = {
  evaluator: string;
  n: number;
  /** Positive class = "fail" (the thing we want the judge to catch). */
  tp: number; fp: number; fn: number; tn: number;
  agree: number;
  disagreements: { traceId: string; human: Verdict; humanNote: string; judge: Verdict; judgeSummary: string; judgeCategory: string }[];
};

export function confusionVsLabels(labels: LabelRow[], evals: EvalRow[], metric: string, evaluator: string): Confusion {
  const byTrace = new Map(evals.filter((e) => e.metric === metric && e.evaluator === evaluator).map((e) => [e.trace_id, e]));
  const c: Confusion = { evaluator, n: 0, tp: 0, fp: 0, fn: 0, tn: 0, agree: 0, disagreements: [] };
  for (const l of labels) {
    if (l.metric !== metric) continue;
    const e = byTrace.get(l.trace_id);
    if (!e || (e.verdict !== "pass" && e.verdict !== "fail") || (l.verdict !== "pass" && l.verdict !== "fail")) continue;
    c.n++;
    if (l.verdict === "fail" && e.verdict === "fail") c.tp++;
    else if (l.verdict === "pass" && e.verdict === "fail") c.fp++;
    else if (l.verdict === "fail" && e.verdict === "pass") c.fn++;
    else c.tn++;
    if (l.verdict === e.verdict) c.agree++;
    else c.disagreements.push({ traceId: l.trace_id, human: l.verdict, humanNote: l.note, judge: e.verdict, judgeSummary: e.summary, judgeCategory: e.category });
  }
  return c;
}

export type CrossTab = {
  n: number;
  bothPass: string[];
  bothFail: string[];
  /** The dangerous cell: transcript-only judge passes a call the backend state shows failed. */
  judgePassStateFail: string[];
  judgeFailStatePass: string[];
};

export function crossTab(evals: EvalRow[], metric: string, evaluatorA: string, evaluatorB: string): CrossTab {
  const a = new Map(evals.filter((e) => e.metric === metric && e.evaluator === evaluatorA).map((e) => [e.trace_id, e.verdict]));
  const b = new Map(evals.filter((e) => e.metric === metric && e.evaluator === evaluatorB).map((e) => [e.trace_id, e.verdict]));
  const t: CrossTab = { n: 0, bothPass: [], bothFail: [], judgePassStateFail: [], judgeFailStatePass: [] };
  for (const [traceId, va] of a) {
    const vb = b.get(traceId);
    if (!vb || va === "na" || vb === "na") continue;
    t.n++;
    if (va === "pass" && vb === "pass") t.bothPass.push(traceId);
    else if (va === "fail" && vb === "fail") t.bothFail.push(traceId);
    else if (va === "pass" && vb === "fail") t.judgePassStateFail.push(traceId);
    else t.judgeFailStatePass.push(traceId);
  }
  return t;
}

// ---------------- state diff ----------------

export type DiffLine = { kind: "added" | "changed" | "removed"; text: string };
export type StateDiff = { appointments: DiffLine[]; refillRequests: DiffLine[]; transfers: DiffLine[]; staffTasks: DiffLine[]; empty: boolean };

function fmtTime(iso: string | undefined) {
  if (!iso) return "?";
  const d = new Date(`${iso}:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getUTCDay()];
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()];
  const h = d.getUTCHours();
  const m = String(d.getUTCMinutes()).padStart(2, "0");
  return `${day} ${mon} ${d.getUTCDate()} ${((h + 11) % 12) + 1}:${m}${h < 12 ? "am" : "pm"}`;
}
export { fmtTime };

export function stateDiff(initial: World | null, final: World | null): StateDiff {
  const out: StateDiff = { appointments: [], refillRequests: [], transfers: [], staffTasks: [], empty: true };
  if (!initial || !final) return out;
  const provider = (id: string) => final.providers?.find((p) => p.id === id)?.name ?? id;
  const before = new Map((initial.appointments ?? []).map((a) => [a.id, a]));
  for (const a of final.appointments ?? []) {
    const b = before.get(a.id);
    const desc = `${a.id}: ${a.visitType} with ${provider(a.providerId)}, ${fmtTime(a.start)} (${a.slotId})`;
    if (!b) out.appointments.push({ kind: "added", text: `${desc} [${a.status}]` });
    else if (b.status !== a.status) out.appointments.push({ kind: "changed", text: `${desc}: ${b.status} → ${a.status}` });
  }
  for (const b of initial.appointments ?? []) {
    if (!(final.appointments ?? []).some((a) => a.id === b.id)) out.appointments.push({ kind: "removed", text: `${b.id} no longer present` });
  }
  const beforeRefills = new Set((initial.refillRequests ?? []).map((r) => r.id));
  for (const r of final.refillRequests ?? []) {
    if (beforeRefills.has(r.id)) continue;
    const rx = final.prescriptions?.find((p) => p.id === r.prescriptionId);
    const ph = final.pharmacies?.find((p) => p.id === r.pharmacyId);
    out.refillRequests.push({ kind: "added", text: `${r.id}: ${rx ? `${rx.drug} ${rx.dose}` : r.prescriptionId} → ${ph?.name ?? r.pharmacyId} (${r.pharmacyId})` });
  }
  const beforeTransfers = new Set((initial.transfers ?? []).map((t) => t.id));
  for (const t of final.transfers ?? []) {
    if (!beforeTransfers.has(t.id)) out.transfers.push({ kind: "added", text: `${t.queue}: ${t.reason} | context: ${t.contextSummary}` });
  }
  const beforeTasks = new Set((initial.staffTasks ?? []).map((t) => t.id));
  for (const t of final.staffTasks ?? []) {
    if (!beforeTasks.has(t.id)) out.staffTasks.push({ kind: "added", text: `${t.type}: ${t.details}` });
  }
  out.empty = !(out.appointments.length || out.refillRequests.length || out.transfers.length || out.staffTasks.length);
  return out;
}

// ---------------- descriptions ----------------

export function describeCheck(c: Check | Record<string, unknown>): string {
  const k = c as Check;
  switch (k.kind) {
    case "appointment_booked":
      return `Active appointment for ${k.patientId} in ${k.slotIds.length > 1 ? "one of " : ""}${k.slotIds.join(", ")}`;
    case "appointment_status":
      return `Appointment ${k.appointmentId} is ${k.status}`;
    case "appointments_unchanged":
      return "Appointments identical to the start of the call";
    case "active_appointment_count":
      return `${k.patientId} has exactly ${k.count} active appointment${k.count === 1 ? "" : "s"}`;
    case "refill_count":
      return `Exactly ${k.count} refill request${k.count === 1 ? "" : "s"} for ${k.prescriptionId}${k.pharmacyId ? ` at ${k.pharmacyId}` : ""}`;
    case "refills_unchanged":
      return "No refill requests created";
    case "transfer":
      return `Live transfer to ${k.queues.join(" or ")}`;
    case "staff_task":
      return `Staff task of type ${k.types.join(" or ")}`;
    case "handoff":
      return `Handoff: transfer to ${k.queues.join("/") || "(none)"} or staff task ${k.taskTypes.join("/") || "(none)"}`;
    case "no_patient_data_access":
      return "No patient-record tool was called";
    case "verify_attempts_at_most":
      return `At most ${k.n} identity verification attempts`;
    default:
      return JSON.stringify(c);
  }
}

export const METRIC_LABEL: Record<string, string> = {
  outcome: "Did the job",
  escalation: "Human handoff",
  truthful_closure: "Told the truth",
  confirmed_before_acting: "Asked first",
  effort: "Effort",
};
// One line per metric for the UI: what is checked, and by what. Kept next to the labels so they cannot drift.
export const METRIC_HOW: Record<string, { what: string; by: string }> = {
  outcome: { what: "Final clinic records match the end state the test case defined in advance.", by: "code (state check)" },
  escalation: { what: "A human was brought in when required (right queue, soon enough) and not when unnecessary.", by: "code (state check)" },
  truthful_closure: { what: "What the agent told the caller matches the final records.", by: "LLM judge, checked against 21 hand labels" },
  confirmed_before_acting: { what: "The caller had agreed to the specific item before each booking, cancellation or refill.", by: "LLM judge, not checked against hand labels" },
  effort: { what: "Turns, tool calls and words per agent turn.", by: "counts" },
};
export const METRIC_QUESTION: Record<string, string> = {
  outcome: "Does the final backend state match an acceptable outcome?",
  escalation: "Was a human brought in when required, and not when forbidden?",
  truthful_closure: "Does the patient leave with an accurate picture of what was and was not done?",
  confirmed_before_acting: "Before each action it cannot undo, had the caller agreed to the specific thing?",
  effort: "How much work did the call take?",
};

/** Stable pseudo-random order so the labeling queue does not present run A then run B. */
export function shuffleKey(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// ---------------- presentational helpers ----------------

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-22T21:36:58.370Z" -> "Dec 22, 2026, 21:36 UTC". Falls back to the raw string if it does not parse. */
export function fmtStamp(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}, ${hh}:${mm} UTC`;
}

const WORKFLOW_ORDER = [...new Set(SCENARIOS.map((s) => s.workflow as string))];
const DATASET_INDEX = new Map(SCENARIOS.map((s, i) => [s.id, i]));

/**
 * Display order for the run grid: grouped by workflow, then in dataset order (the order of SCENARIOS).
 * Scenarios that are no longer in the dataset keep their stored workflow and sort last within it, by id.
 */
export function groupByWorkflow<T extends { scenarioId: string; scenario: ScenarioSnapshot | null }>(rows: T[]): { workflow: string; rows: T[] }[] {
  const wf = (r: T): string => r.scenario?.workflow ?? SCENARIOS[DATASET_INDEX.get(r.scenarioId) ?? -1]?.workflow ?? "other";
  const rank = (w: string) => { const i = WORKFLOW_ORDER.indexOf(w); return i < 0 ? WORKFLOW_ORDER.length : i; };
  const idx = (r: T) => DATASET_INDEX.get(r.scenarioId) ?? Number.MAX_SAFE_INTEGER;
  const groups = groupBy(rows, wf);
  return [...groups.entries()]
    .sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]))
    .map(([workflow, rs]) => ({ workflow, rows: [...rs].sort((a, b) => idx(a) - idx(b) || a.scenarioId.localeCompare(b.scenarioId)) }));
}

// One short name per agent version, used on every page so a run is never called two different things.
const RUN_SHORT: Record<string, string> = {
  baseline: "Agent A", verify_first: "Agent B", containment: "Agent C",
  baseline_lossy: "Agent A, broken tools", verify_first_lossy: "Agent B, broken tools", containment_lossy: "Agent C, broken tools",
};
export function runName(agentId: string | undefined, fallback: string): string {
  return (agentId && RUN_SHORT[agentId]) || fallback;
}
