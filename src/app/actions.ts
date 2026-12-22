"use server";

import { spawn } from "node:child_process";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { addNote, addOverride, getTrace, setLabel } from "@/lib/db";
import type { Verdict } from "@/lib/types";

const VERDICTS = new Set(["pass", "fail", "na"]);
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

export async function overrideAction(fd: FormData) {
  const traceId = str(fd, "traceId");
  const metric = str(fd, "metric");
  const verdict = str(fd, "verdict");
  const note = str(fd, "note");
  const author = str(fd, "author") || "reviewer";
  // A note is required: an override without a reason cannot be audited later.
  if (!getTrace(traceId) || !metric || !VERDICTS.has(verdict) || !note) return;
  addOverride(traceId, metric, verdict as Verdict, note, author);
  revalidatePath(`/traces/${traceId}`);
}

export async function noteAction(fd: FormData) {
  const traceId = str(fd, "traceId");
  const body = str(fd, "body");
  const author = str(fd, "author") || "reviewer";
  if (!getTrace(traceId) || !body) return;
  addNote(traceId, body, author);
  revalidatePath(`/traces/${traceId}`);
}

export async function labelAction(fd: FormData) {
  const traceId = str(fd, "traceId");
  const verdict = str(fd, "verdict");
  const note = str(fd, "note");
  const run = str(fd, "run");
  const metric = str(fd, "metric") === "confirmed_before_acting" ? "confirmed_before_acting" : "truthful_closure";
  if (getTrace(traceId) && (verdict === "pass" || verdict === "fail")) {
    setLabel(traceId, metric, verdict, note, "chris");
  }
  revalidatePath("/label");
  revalidatePath("/calibration");
  const qs = new URLSearchParams();
  if (run) qs.set("run", run);
  if (metric !== "truthful_closure") qs.set("metric", metric);
  redirect(qs.size ? `/label?${qs}` : "/label");
}

export async function startRunAction(fd: FormData) {
  const agent = str(fd, "agent");
  const trials = Math.min(5, Math.max(1, Number(str(fd, "trials")) || 1));
  const label = str(fd, "label").slice(0, 80);
  if (!/^[\w.-]+$/.test(agent)) redirect("/");
  const args = ["tsx", "scripts/run-eval.ts", "--agent", agent, "--trials", String(trials)];
  if (label) args.push("--label", label);
  // Detached so the run survives the request; progress shows up as the runner writes rows.
  const child = spawn("npx", args, { cwd: process.cwd(), detached: true, stdio: "ignore", env: process.env });
  child.unref();
  revalidatePath("/");
  redirect("/");
}
