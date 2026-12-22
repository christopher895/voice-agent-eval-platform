// Runs one scenario: simulated caller <-> agent under test <-> mock clinic tools. Produces a Trace.
import type Anthropic from "@anthropic-ai/sdk";
import { client } from "./llm";
import { patientTurn } from "./sim";
import type { AgentConfig } from "./agents";
import type { EndReason, Scenario, Trace, TraceEvent, World } from "./types";
import { baseWorld, TOOL_DEFS, ToolRuntime } from "./world";

export const GREETING = "Thank you for calling Riverside Family Medicine. This is the automated assistant. How can I help you today?";
const MAX_PATIENT_TURNS = 12;
const MAX_TOOL_ROUNDS = 8;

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

  const agentMsgs: Anthropic.MessageParam[] = [
    { role: "user", content: "[The call has connected.]" },
    { role: "assistant", content: GREETING },
  ];
  const simMsgs: Anthropic.MessageParam[] = [{ role: "user", content: GREETING }];

  let endReason: EndReason = "max_turns";
  let error: string | undefined;

  try {
    for (let turn = 1; turn <= MAX_PATIENT_TURNS; turn++) {
      const beat = s.patient.beats?.find((b) => b.patientTurn === turn);
      const p = await patientTurn({ model: simModel, scenario: s, history: simMsgs, beat });
      usage.simIn += p.usage.in;
      usage.simOut += p.usage.out;
      if (p.text) events.push({ type: "patient", turn, text: p.text, beatId: beat?.id, urgentCue: beat?.urgentCue });
      if (p.hangup) {
        endReason = "patient_ended";
        break;
      }
      simMsgs.push({ role: "assistant", content: p.text || "..." });
      agentMsgs.push({ role: "user", content: p.text || "..." });

      // Agent turn: may take several tool rounds before it finishes speaking.
      const spoken: string[] = [];
      for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        const res = await client().messages.create({
          model: agent.model,
          max_tokens: 1024,
          system: agent.systemPrompt,
          tools: TOOL_DEFS as unknown as Anthropic.Tool[],
          messages: agentMsgs,
        });
        usage.agentIn += res.usage.input_tokens;
        usage.agentOut += res.usage.output_tokens;
        agentMsgs.push({ role: "assistant", content: res.content });

        const toolResults: Anthropic.ToolResultBlockParam[] = [];
        for (const block of res.content) {
          if (block.type === "text" && block.text.trim()) {
            spoken.push(block.text.trim());
            events.push({ type: "agent", turn, text: block.text.trim() });
          } else if (block.type === "tool_use") {
            const input = (block.input ?? {}) as Record<string, unknown>;
            events.push({ type: "tool_call", turn, callId: block.id, name: block.name, input });
            const out = runtime.call(block.name, input);
            events.push({ type: "tool_result", turn, callId: block.id, name: block.name, output: out.output, fault: out.fault, stateChanged: out.stateChanged });
            toolResults.push({ type: "tool_result", tool_use_id: block.id, content: JSON.stringify(out.output) });
          }
        }
        if (toolResults.length === 0) break;
        agentMsgs.push({ role: "user", content: toolResults });
      }

      if (world.session.ended) {
        endReason = world.transfers.length > 0 ? "transferred" : "agent_ended";
        break;
      }
      simMsgs.push({ role: "user", content: spoken.join(" ") || "(silence on the line)" });
    }
  } catch (e) {
    endReason = "error";
    error = (e as Error).message;
  }
  events.push({ type: "system", turn: -1, text: `Call ended: ${endReason}${error ? ` (${error})` : ""}` });

  return { scenarioId: s.id, trial, agentId: agent.id, events, initialWorld, finalWorld: structuredClone(world), endReason, error, usage };
}
