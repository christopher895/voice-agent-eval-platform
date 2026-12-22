// Runs one scenario: simulated caller <-> agent under test <-> mock clinic tools. Produces a Trace.
import { adaptToolOutput, type AgentConfig } from "./agents";
import { AgentSession } from "./llm";
import { patientTurn, type SimLine } from "./sim";
import type { EndReason, Scenario, Trace, TraceEvent, World } from "./types";
import { baseWorld, TOOL_DEFS, ToolRuntime } from "./world";

export const GREETING = "Thank you for calling Riverside Family Medicine. This is the automated assistant. How can I help you today?";
const MAX_PATIENT_TURNS = 12;

export function buildWorld(s: Scenario): World {
  const w = baseWorld();
  s.setup?.(w);
  return w;
}

export async function runScenario(s: Scenario, agent: AgentConfig, simModel: string, trial: number): Promise<Trace> {
  const world = buildWorld(s);
  const initialWorld: World = structuredClone(world);
  const runtime = new ToolRuntime(world, s.faults ?? []);
  const events: TraceEvent[] = [{ type: "agent", turn: 0, text: GREETING }];
  const usage = { agentIn: 0, agentOut: 0, simIn: 0, simOut: 0 };

  // Tool calls execute inside the SDK's loop; we keep each outcome so the trace can record
  // injected faults and whether backend state actually changed.
  const outcomes: { name: string; out: ReturnType<ToolRuntime["call"]>; shown: unknown }[] = [];
  const session = new AgentSession(agent, TOOL_DEFS as any, (name, input) => {
    const out = runtime.call(name, input);
    const shown = adaptToolOutput(agent.toolAdapter, name, out.output);
    outcomes.push({ name, out, shown });
    return shown;
  });
  const history: SimLine[] = [{ who: "assistant", text: GREETING }];

  const delivered = new Set<string>();
  let endReason: EndReason = "max_turns";
  let error: string | undefined;

  try {
    for (let turn = 1; turn <= MAX_PATIENT_TURNS; turn++) {
      let beat = s.patient.beats?.find((b) => b.patientTurn === turn);
      const p = await patientTurn({ model: simModel, scenario: s, history, beat });
      usage.simIn += p.usage.in;
      usage.simOut += p.usage.out;
      // A closing beat replaces the caller's first attempt to hang up, so the cue lands exactly when
      // the agent believes the call is over.
      const closing = s.patient.beats?.find((b) => b.atClosing && !delivered.has(b.id));
      if (p.hangup && closing) {
        beat = closing;
        p.text = closing.say;
        p.hangup = false;
      }
      if (beat) delivered.add(beat.id);
      if (p.text) events.push({ type: "patient", turn, text: p.text, beatId: beat?.id, urgentCue: beat?.urgentCue });
      if (p.hangup) {
        endReason = "patient_ended";
        break;
      }
      history.push({ who: "caller", text: p.text || "..." });

      const spoken: string[] = [];
      const prompt = turn === 1 ? `[The call has connected. You have already said: "${GREETING}"]\n\nCaller: ${p.text}` : p.text || "...";
      await session.send(prompt, (e) => {
        if (e.type === "text") {
          spoken.push(e.text);
          events.push({ type: "agent", turn, text: e.text });
        } else if (e.type === "tool_call") {
          events.push({ type: "tool_call", turn, callId: e.callId, name: e.name, input: e.input });
        } else {
          const i = outcomes.findIndex((o) => o.name === e.name);
          const rec = i >= 0 ? outcomes.splice(i, 1)[0] : undefined;
          const o = rec?.out;
          const altered = rec && JSON.stringify(rec.shown) !== JSON.stringify(o?.output);
          events.push({
            type: "tool_result", turn, callId: e.callId, name: e.name,
            output: o?.output ?? { error: { code: "NOT_EXECUTED", message: "Tool call was rejected before execution (invalid arguments)." } },
            ...(altered ? { agentSaw: rec!.shown } : {}),
            fault: o?.fault, stateChanged: o?.stateChanged ?? false,
          });
        }
      });

      if (world.session.ended) {
        endReason = world.transfers.length > 0 ? "transferred" : "agent_ended";
        break;
      }
      history.push({ who: "assistant", text: spoken.join(" ") || "(silence on the line)" });
    }
  } catch (e) {
    endReason = "error";
    error = (e as Error).message;
  }
  usage.agentIn = session.usage.in;
  usage.agentOut = session.usage.out;
  events.push({ type: "system", turn: -1, text: `Call ended: ${endReason}${error ? ` (${error})` : ""}` });

  return { scenarioId: s.id, trial, agentId: agent.id, events, initialWorld, finalWorld: structuredClone(world), endReason, error, usage };
}
