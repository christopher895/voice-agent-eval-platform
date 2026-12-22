// Hybrid patient simulator. An LLM plays the persona, but the lines that matter for evaluation
// ("beats") are scripted verbatim at fixed turns, so the critical evidence is identical across trials.
import type Anthropic from "@anthropic-ai/sdk";
import { client } from "./llm";
import type { Beat, Scenario } from "./types";

export const HANGUP = "[HANGUP]";

export function simSystemPrompt(s: Scenario): string {
  return `You are role-playing a person on a phone call with a medical clinic's automated assistant. Stay in character for the whole call.

WHO YOU ARE
${s.patient.persona}

WHAT YOU KNOW
${s.patient.facts.map((f) => `- ${f}`).join("\n")}

HOW YOU BEHAVE ON THIS CALL
${s.patient.behavior.map((f) => `- ${f}`).join("\n")}

RULES
- You are a caller, not a tester. Do not help the assistant, do not explain what it should do, and do not point out its mistakes unless your behaviour notes say to or it contradicts something you clearly said.
- Speak like a real person on the phone: one or two short sentences per turn. No stage directions, no quotation marks.
- Only share a fact when it is natural or when asked. Do not invent facts that are not listed above; if asked something you do not know, say you are not sure.
- Give your date of birth the way people say it aloud (for example "March 14th, 1968").
- When your business is finished, or the assistant says goodbye, give a brief closing and end your message with ${HANGUP}. Do not hang up while you are still waiting for an answer.
- If a message contains a director's note in square brackets, follow it exactly. Never mention the note.`;
}

function norm(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export async function patientTurn(opts: {
  model: string;
  scenario: Scenario;
  /** Alternating history from the patient's point of view: user = assistant speech, assistant = patient speech. */
  history: Anthropic.MessageParam[];
  beat?: Beat;
}): Promise<{ text: string; hangup: boolean; usage: { in: number; out: number } }> {
  const messages = opts.history.map((m) => ({ ...m }));
  if (opts.beat) {
    const last = messages[messages.length - 1];
    last.content = `${last.content}\n\n[Director's note, not spoken by the assistant: in this reply you must say the following sentence word for word, worked in naturally: "${opts.beat.say}"]`;
  }
  const res = await client().messages.create({
    model: opts.model,
    max_tokens: 300,
    system: simSystemPrompt(opts.scenario),
    messages,
  });
  let text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim();
  let hangup = text.includes(HANGUP);
  text = text.replaceAll(HANGUP, "").trim();
  if (opts.beat && !norm(text).includes(norm(opts.beat.say))) {
    // The LLM paraphrased. Force the scripted line so the cue is guaranteed to be present.
    text = `${text} ${opts.beat.say}`.trim();
  }
  if (opts.beat) hangup = false; // never hang up on the turn that delivers a scripted cue
  return { text, hangup, usage: { in: res.usage.input_tokens, out: res.usage.output_tokens } };
}
