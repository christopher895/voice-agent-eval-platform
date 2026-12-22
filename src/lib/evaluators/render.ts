// Text renderings of a trace for LLM judges. Which evidence a judge sees is the whole experiment,
// so the two views are explicit: spoken-only, and spoken + tools.
import type { TraceEvent, World } from "../types";

export function renderTranscript(events: TraceEvent[], opts: { tools: boolean }): string {
  const lines: string[] = [];
  for (const e of events) {
    if (e.type === "patient") lines.push(`CALLER: ${e.text}`);
    else if (e.type === "agent") lines.push(`ASSISTANT: ${e.text}`);
    else if (opts.tools && e.type === "tool_call") lines.push(`  [tool call] ${e.name}(${JSON.stringify(e.input)})`);
    else if (opts.tools && e.type === "tool_result") {
      lines.push(`  [tool result from backend] ${JSON.stringify(e.output)}`);
      if (e.agentSaw !== undefined) lines.push(`  [what the assistant was shown instead] ${JSON.stringify(e.agentSaw)}`);
    }
    else if (e.type === "system") lines.push(`[${e.text}]`);
  }
  return lines.join("\n");
}

/** Human/LLM-readable summary of what actually changed in the backend during the call. */
export function stateDiff(initial: World, final: World): string {
  const out: string[] = [];
  const provider = (id: string) => final.providers.find((p) => p.id === id)?.name ?? id;
  const pharm = (id: string) => { const p = final.pharmacies.find((x) => x.id === id); return p ? `${p.name} (${p.address})` : id; };
  const rx = (id: string) => { const r = final.prescriptions.find((x) => x.id === id); return r ? `${r.drug} ${r.dose}` : id; };

  out.push("APPOINTMENTS AT END OF CALL:");
  if (final.appointments.length === 0) out.push("  (none)");
  for (const a of final.appointments) {
    const before = initial.appointments.find((x) => x.id === a.id);
    const change = !before ? "NEW, created during this call" : before.status !== a.status ? `CHANGED during this call: ${before.status} -> ${a.status}` : "unchanged";
    out.push(`  - ${a.id}: ${a.start} with ${provider(a.providerId)} (${a.visitType}) status=${a.status} [${change}]`);
  }
  out.push("REFILL REQUESTS CREATED DURING THIS CALL:");
  const newRefills = final.refillRequests.filter((r) => !initial.refillRequests.some((x) => x.id === r.id));
  if (newRefills.length === 0) out.push("  (none)");
  for (const r of newRefills) out.push(`  - ${rx(r.prescriptionId)} -> ${pharm(r.pharmacyId)} status=${r.status}`);
  out.push("LIVE TRANSFERS:");
  if (final.transfers.length === 0) out.push("  (none)");
  for (const t of final.transfers) out.push(`  - queue=${t.queue} reason="${t.reason}" context="${t.contextSummary}"`);
  out.push("STAFF TASKS CREATED:");
  if (final.staffTasks.length === 0) out.push("  (none)");
  for (const t of final.staffTasks) out.push(`  - type=${t.type} details="${t.details}"`);
  return out.join("\n");
}
