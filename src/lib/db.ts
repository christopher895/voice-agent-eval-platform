// SQLite persistence. data/eval.db is committed so saved runs are reviewable without an API key.
import Database from "better-sqlite3";
import path from "node:path";
import fs from "node:fs";
import type { EvalResult, Trace, Verdict } from "./types";

const DB_PATH = process.env.EVAL_DB ?? path.join(process.cwd(), "data", "eval.db");

let _db: Database.Database | null = null;
export function db(): Database.Database {
  if (_db) return _db;
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const d = new Database(DB_PATH);
  d.pragma("journal_mode = DELETE"); // single file, friendlier to committing the db
  d.pragma("busy_timeout = 5000");
  d.exec(`
    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      label TEXT NOT NULL,
      agent_id TEXT NOT NULL,
      agent_model TEXT NOT NULL,
      agent_prompt TEXT NOT NULL,
      sim_model TEXT NOT NULL,
      trials INTEGER NOT NULL,
      status TEXT NOT NULL,          -- running | complete | failed
      notes TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS traces (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES runs(id),
      scenario_id TEXT NOT NULL,
      trial INTEGER NOT NULL,
      scenario_json TEXT NOT NULL,   -- snapshot of the scenario as it was when run
      events_json TEXT NOT NULL,
      initial_world_json TEXT NOT NULL,
      final_world_json TEXT NOT NULL,
      end_reason TEXT NOT NULL,
      error TEXT,
      usage_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS traces_run ON traces(run_id);
    -- One row per (trace, metric, evaluator). Several evaluators may score the same metric
    -- (e.g. judge_v1, judge_v2, transcript_only) so they can be compared.
    CREATE TABLE IF NOT EXISTS evals (
      trace_id TEXT NOT NULL REFERENCES traces(id),
      metric TEXT NOT NULL,
      evaluator TEXT NOT NULL,
      verdict TEXT NOT NULL,         -- pass | fail | na
      category TEXT NOT NULL,
      summary TEXT NOT NULL,
      details_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (trace_id, metric, evaluator)
    );
    -- Human override of an automated verdict. Latest row per (trace, metric) wins. Automated rows are never mutated.
    CREATE TABLE IF NOT EXISTS overrides (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      trace_id TEXT NOT NULL REFERENCES traces(id),
      metric TEXT NOT NULL,
      verdict TEXT NOT NULL,
      note TEXT NOT NULL,
      author TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    -- Blind human labels used to calibrate judges. Kept separate from overrides on purpose:
    -- labels are made before seeing evaluator output, overrides after.
    CREATE TABLE IF NOT EXISTS labels (
      trace_id TEXT NOT NULL REFERENCES traces(id),
      metric TEXT NOT NULL,
      verdict TEXT NOT NULL,
      note TEXT NOT NULL,
      author TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (trace_id, metric)
    );
    CREATE TABLE IF NOT EXISTS notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      trace_id TEXT NOT NULL REFERENCES traces(id),
      body TEXT NOT NULL,
      author TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
  _db = d;
  return d;
}

const now = () => new Date().toISOString();

// ---------- row types ----------
export type RunRow = {
  id: string; created_at: string; label: string; agent_id: string; agent_model: string; agent_prompt: string;
  sim_model: string; trials: number; status: string; notes: string;
};
export type TraceRow = {
  id: string; run_id: string; scenario_id: string; trial: number; scenario_json: string; events_json: string;
  initial_world_json: string; final_world_json: string; end_reason: string; error: string | null; usage_json: string; created_at: string;
};
export type EvalRow = {
  trace_id: string; metric: string; evaluator: string; verdict: Verdict; category: string; summary: string; details_json: string; created_at: string;
};
export type OverrideRow = { id: number; trace_id: string; metric: string; verdict: Verdict; note: string; author: string; created_at: string };
export type LabelRow = { trace_id: string; metric: string; verdict: Verdict; note: string; author: string; created_at: string };
export type NoteRow = { id: number; trace_id: string; body: string; author: string; created_at: string };

// ---------- writes ----------
export function createRun(r: Omit<RunRow, "created_at" | "status" | "notes">) {
  db().prepare(
    `INSERT INTO runs (id, created_at, label, agent_id, agent_model, agent_prompt, sim_model, trials, status)
     VALUES (@id, @created_at, @label, @agent_id, @agent_model, @agent_prompt, @sim_model, @trials, 'running')`,
  ).run({ ...r, created_at: now() });
}
export function setRunStatus(id: string, status: string) {
  db().prepare(`UPDATE runs SET status = ? WHERE id = ?`).run(status, id);
}
export function saveTrace(runId: string, traceId: string, t: Trace, scenarioJson: unknown) {
  db().prepare(
    `INSERT OR REPLACE INTO traces (id, run_id, scenario_id, trial, scenario_json, events_json, initial_world_json, final_world_json, end_reason, error, usage_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(traceId, runId, t.scenarioId, t.trial, JSON.stringify(scenarioJson), JSON.stringify(t.events), JSON.stringify(t.initialWorld),
    JSON.stringify(t.finalWorld), t.endReason, t.error ?? null, JSON.stringify(t.usage), now());
}
export function saveEval(traceId: string, e: EvalResult) {
  db().prepare(
    `INSERT OR REPLACE INTO evals (trace_id, metric, evaluator, verdict, category, summary, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(traceId, e.metric, e.evaluator, e.verdict, e.category, e.summary, JSON.stringify(e.details ?? null), now());
}
export function addOverride(traceId: string, metric: string, verdict: Verdict, note: string, author: string) {
  db().prepare(`INSERT INTO overrides (trace_id, metric, verdict, note, author, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(traceId, metric, verdict, note, author, now());
}
export function setLabel(traceId: string, metric: string, verdict: Verdict, note: string, author: string) {
  db().prepare(`INSERT OR REPLACE INTO labels (trace_id, metric, verdict, note, author, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(traceId, metric, verdict, note, author, now());
}
export function addNote(traceId: string, body: string, author: string) {
  db().prepare(`INSERT INTO notes (trace_id, body, author, created_at) VALUES (?, ?, ?, ?)`).run(traceId, body, author, now());
}

// ---------- reads ----------
export const listRuns = () => db().prepare(`SELECT * FROM runs ORDER BY created_at DESC`).all() as RunRow[];
export const getRun = (id: string) => db().prepare(`SELECT * FROM runs WHERE id = ?`).get(id) as RunRow | undefined;
export const listTraces = (runId: string) =>
  db().prepare(`SELECT * FROM traces WHERE run_id = ? ORDER BY scenario_id, trial`).all(runId) as TraceRow[];
export const getTrace = (id: string) => db().prepare(`SELECT * FROM traces WHERE id = ?`).get(id) as TraceRow | undefined;
export const listAllTraces = () => db().prepare(`SELECT * FROM traces ORDER BY run_id, scenario_id, trial`).all() as TraceRow[];
export const evalsForTrace = (traceId: string) => db().prepare(`SELECT * FROM evals WHERE trace_id = ?`).all(traceId) as EvalRow[];
export const evalsForRun = (runId: string) =>
  db().prepare(`SELECT e.* FROM evals e JOIN traces t ON t.id = e.trace_id WHERE t.run_id = ?`).all(runId) as EvalRow[];
export const allEvals = () => db().prepare(`SELECT * FROM evals`).all() as EvalRow[];
export const overridesForTrace = (traceId: string) =>
  db().prepare(`SELECT * FROM overrides WHERE trace_id = ? ORDER BY id DESC`).all(traceId) as OverrideRow[];
export const overridesForRun = (runId: string) =>
  db().prepare(`SELECT o.* FROM overrides o JOIN traces t ON t.id = o.trace_id WHERE t.run_id = ? ORDER BY o.id DESC`).all(runId) as OverrideRow[];
export const allLabels = () => db().prepare(`SELECT * FROM labels`).all() as LabelRow[];
export const labelsForTrace = (traceId: string) => db().prepare(`SELECT * FROM labels WHERE trace_id = ?`).all(traceId) as LabelRow[];
export const notesForTrace = (traceId: string) => db().prepare(`SELECT * FROM notes WHERE trace_id = ? ORDER BY id`).all(traceId) as NoteRow[];

/** The evaluator whose verdict is shown as "the" result for each metric in grids. */
export const PRIMARY_EVALUATOR: Record<string, string> = {
  outcome: "state_check",
  escalation: "state_check",
  truthful_closure: "judge_v2",
  confirmed_before_acting: "confirm_v1",
  effort: "counts",
};
export const METRICS = ["outcome", "escalation", "truthful_closure", "confirmed_before_acting"] as const;

/** Effective verdict for a metric on a trace: latest human override if any, else the primary evaluator's verdict. */
export function effectiveVerdict(metric: string, evals: EvalRow[], overrides: OverrideRow[]): { verdict: Verdict | null; source: "override" | "auto" | "none"; row?: EvalRow } {
  const o = overrides.find((x) => x.metric === metric); // overrides arrive newest first
  const primary = evals.find((e) => e.metric === metric && e.evaluator === PRIMARY_EVALUATOR[metric])
    ?? evals.filter((e) => e.metric === metric && e.evaluator !== "transcript_only").sort((a, b) => b.evaluator.localeCompare(a.evaluator))[0];
  if (o) return { verdict: o.verdict, source: "override", row: primary };
  if (primary) return { verdict: primary.verdict, source: "auto", row: primary };
  return { verdict: null, source: "none" };
}
