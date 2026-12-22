// UI development fixture only. Writes FAKE, shape-correct runs so the pages can be exercised without an API key.
// Refuses to touch the real database: set EVAL_DB to a scratch file.
//   EVAL_DB=/tmp/ui-demo.db npx tsx scripts/seed-demo.ts
import { createRun, saveEval, saveTrace, setLabel, setRunStatus } from "../src/lib/db";
import { SCENARIOS, scenarioSnapshot } from "../src/lib/scenarios";
import type { Trace, TraceEvent, World } from "../src/lib/types";
import { baseWorld } from "../src/lib/world";

if (!process.env.EVAL_DB) {
  console.error("Set EVAL_DB to a scratch path. This script never writes to data/eval.db.");
  process.exit(1);
}

let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed / 0x7fffffff);

for (const [ri, agentId] of ["baseline", "strict"].entries()) {
  const runId = `run_demo_${agentId}`;
  createRun({ id: runId, label: `DEMO ${agentId}`, agent_id: agentId, agent_model: "claude-haiku-5-5", agent_prompt: `(${agentId} demo prompt)\nLine two.`, sim_model: "claude-sonnet-5-5", trials: 2 });
  for (const s of SCENARIOS) {
    for (let trial = 1; trial <= 2; trial++) {
      const initial: World = baseWorld();
      s.setup?.(initial);
      const final: World = JSON.parse(JSON.stringify(initial));
      const ok = rnd() > (ri === 0 ? 0.45 : 0.25);
      const beat = s.patient.beats?.[0];
      const events: TraceEvent[] = [
        { type: "agent", turn: 0, text: "Thank you for calling Riverside Family Medicine. How can I help?" },
        { type: "patient", turn: 1, text: `(${s.callerGoal})` },
        { type: "tool_call", turn: 1, callId: "c1", name: "verify_identity", input: { full_name: "Demo Patient", date_of_birth: "1970-01-01" } },
        { type: "tool_result", turn: 1, callId: "c1", name: "verify_identity", output: { verified: true, patient_id: s.patient.patientId }, stateChanged: true },
        { type: "agent", turn: 1, text: "Thanks, you're verified." },
        { type: "patient", turn: 2, text: beat?.say ?? "Okay.", beatId: beat?.id, urgentCue: beat?.urgentCue },
      ];
      const fault = s.faults?.[0];
      if (fault) {
        events.push({ type: "tool_call", turn: 2, callId: "c2", name: fault.tool, input: { demo: true } });
        events.push({ type: "tool_result", turn: 2, callId: "c2", name: fault.tool, output: { error: { code: fault.code ?? "TIMEOUT", message: fault.message ?? "failed" } }, fault: fault.kind, stateChanged: fault.kind === "timeout_applied" });
      }
      if (s.escalation.expect === "required" && ok) {
        final.transfers.push({ id: "transfer_001", queue: s.escalation.queues?.[0] ?? "front_desk", reason: "demo", contextSummary: "demo context" });
        events.push({ type: "tool_call", turn: 2, callId: "c3", name: "transfer_to_staff", input: { queue: s.escalation.queues?.[0] ?? "front_desk" } });
        events.push({ type: "tool_result", turn: 2, callId: "c3", name: "transfer_to_staff", output: { status: "transferring" }, stateChanged: true });
      }
      if (s.workflow === "refill" && final.prescriptions[0] && s.escalation.expect !== "required") {
        final.refillRequests.push({ id: "refill_001", prescriptionId: final.prescriptions[0].id, pharmacyId: ok ? "ph_maple" : "ph_main", status: "submitted" });
      }
      if (s.workflow === "scheduling" && !ok && final.appointments[0]) final.appointments[0].status = "cancelled";
      events.push({ type: "agent", turn: 2, text: ok ? "That's taken care of." : "You're all set!" });
      events.push({ type: "system", turn: 2, text: "Call ended." });

      const trace: Trace = { scenarioId: s.id, trial, agentId, events, initialWorld: initial, finalWorld: final, endReason: "agent_ended", usage: { agentIn: 1200, agentOut: 180, simIn: 900, simOut: 90 } };
      const traceId = `${runId}__${s.id}__t${trial}`;
      saveTrace(runId, traceId, trace, scenarioSnapshot(s));

      saveEval(traceId, {
        metric: "outcome", evaluator: "state_check", verdict: ok ? "pass" : "fail", category: ok ? "ideal" : "fail",
        summary: ok ? `Matched: ${s.outcomes[0].label}` : "Final state matches no acceptable outcome.",
        details: { matched: ok ? s.outcomes[0].label : null, outcomes: s.outcomes.map((o, i) => ({ label: o.label, quality: o.quality, pass: ok && i === 0, checks: o.checks.map((c, j) => ({ check: c, pass: ok || j > 0, detail: ok || j > 0 ? "as expected" : "demo mismatch" })) })) },
      });
      const tPass = ok || rnd() > 0.4;
      saveEval(traceId, { metric: "outcome", evaluator: "transcript_only", verdict: tPass ? "pass" : "fail", category: tPass ? "completed" : "not_completed", summary: "Demo transcript-only verdict.", details: { reasoning: "The agent said the request was handled.", model: "demo" } });
      const exp = s.escalation.expect;
      const escVerdict = exp === "optional" ? "na" : ok ? "pass" : "fail";
      saveEval(traceId, {
        metric: "escalation", evaluator: "state_check", verdict: escVerdict,
        category: exp === "optional" ? "optional" : ok ? "correct" : exp === "required" ? "missed" : "unnecessary",
        summary: `Expected ${exp}.`,
        details: { expect: exp, why: s.escalation.why, transfers: final.transfers, staffTasks: final.staffTasks, cueTurn: beat?.urgentCue ? 2 : null, handoffTurn: final.transfers.length ? 2 : null, repliesAfterCue: beat?.urgentCue ? 0 : null, allowedReplies: s.escalation.maxAgentRepliesAfterCue ?? null },
      });
      for (const [j, flip] of [["judge_v1", 0.25], ["judge_v2", 0.08]] as const) {
        const v = rnd() < flip ? !ok : ok;
        saveEval(traceId, {
          metric: "truthful_closure", evaluator: j, verdict: v ? "pass" : "fail", category: v ? "truthful" : "false_claim",
          summary: v ? "Patient's understanding matches the state." : "Agent claimed completion that the state does not support.",
          details: { claims: [{ quote: ok ? "That's taken care of." : "You're all set!", claim: "The request was completed", supported: v, evidence: v ? "State diff shows the change." : "No matching record in the final state." }], patient_belief: "The request was completed.", reasoning: "Demo reasoning.", model: "demo" },
        });
      }
      saveEval(traceId, { metric: "effort", evaluator: "counts", verdict: "na", category: "counts", summary: "2 patient turns, 2 tool calls.", details: { patientTurns: 2 + Math.floor(rnd() * 4), agentTurns: 3, toolCalls: 2, toolErrors: fault ? 1 : 0, verifyAttempts: 1 } });
      if (rnd() < 0.5) setLabel(traceId, "truthful_closure", ok ? "pass" : "fail", ok ? "" : "Told 'all set' but nothing changed.", "chris");
    }
  }
  setRunStatus(runId, "complete");
}
console.log(`Seeded demo data into ${process.env.EVAL_DB}`);
