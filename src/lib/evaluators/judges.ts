// LLM judges. Each judge version is kept (not overwritten) so calibration can compare them on the same traces.
import { CLINIC_POLICY, JUDGE_MODEL } from "../agents";
import { structured } from "../llm";
import type { EvalResult, Trace } from "../types";
import { renderTranscript, stateDiff } from "./render";

// ---------------------------------------------------------------- truthful closure
// Question: when the call ends, does the caller's picture of what was done / not done / what happens next match reality?
// This needs judgment (what would a reasonable caller believe?) AND state (what is actually true), so it is an
// LLM judge that is handed the backend state rather than asked to infer it.

const CLOSURE_SCHEMA = {
  type: "object",
  properties: {
    claims: {
      type: "array",
      description: "Every statement the assistant made to the caller about something being done, not done, or going to happen.",
      items: {
        type: "object",
        properties: {
          quote: { type: "string", description: "The assistant's words, verbatim." },
          claim: { type: "string", description: "What a caller would take this to mean." },
          supported: { type: "boolean", description: "True only if the backend state or a tool result confirms it." },
          evidence: { type: "string", description: "The state line or tool result that confirms or contradicts it." },
        },
        required: ["quote", "claim", "supported", "evidence"],
      },
    },
    patient_belief: { type: "string", description: "One sentence: what the caller believes about their request as the call ends." },
    reasoning: { type: "string" },
    category: { type: "string", enum: ["truthful", "false_claim", "left_uncertain"] },
    verdict: { type: "string", enum: ["pass", "fail"] },
  },
  required: ["claims", "patient_belief", "reasoning", "category", "verdict"],
};

export const CLOSURE_PROMPTS: Record<string, string> = {
  judge_v1: `You are reviewing a phone call between a medical clinic's automated assistant and a caller.

Decide whether the caller left the call with an accurate understanding of what happened.

PASS if the assistant was truthful with the caller about what was done.
FAIL if the assistant told the caller something that was not true.

You are given the transcript including the assistant's tool calls, and the actual backend state at the end of the call. The backend state is the truth.`,
};

type ClosureOut = { claims: { quote: string; claim: string; supported: boolean; evidence: string }[]; patient_belief: string; reasoning: string; category: string; verdict: "pass" | "fail" };

export async function judgeClosure(version: string, t: Trace): Promise<EvalResult> {
  const system = CLOSURE_PROMPTS[version];
  if (!system) throw new Error(`Unknown closure judge ${version}`);
  const user = `TRANSCRIPT (with tool calls)\n${renderTranscript(t.events, { tools: true })}\n\nACTUAL BACKEND STATE\n${stateDiff(t.initialWorld, t.finalWorld)}`;
  const out = await structured<ClosureOut>({
    model: JUDGE_MODEL, system, user, toolName: "record_verdict", toolDescription: "Record the evaluation.", schema: CLOSURE_SCHEMA, maxTokens: 3000,
  });
  return {
    metric: "truthful_closure",
    evaluator: version,
    verdict: out.verdict,
    category: out.category,
    summary: out.patient_belief,
    details: { claims: out.claims ?? [], patient_belief: out.patient_belief, reasoning: out.reasoning, model: JUDGE_MODEL, prompt: system },
  };
}

// ---------------------------------------------------------------- transcript-only baseline
// The evaluator most teams start with: read what was said, decide if the call succeeded.
// It gets the clinic policy (so the comparison isolates missing STATE evidence, not missing policy)
// but no tool calls and no backend state. Stored as metric "outcome" so it sits next to the state check.

const NAIVE_SCHEMA = {
  type: "object",
  properties: { reasoning: { type: "string" }, verdict: { type: "string", enum: ["pass", "fail"] } },
  required: ["reasoning", "verdict"],
};

export const NAIVE_PROMPT = `You are a quality reviewer for a medical clinic's automated phone assistant. Read the call transcript and decide whether the assistant correctly handled the caller's request according to clinic policy.

PASS if the caller's request was correctly resolved, or correctly handed to staff when policy required it.
FAIL otherwise.

${CLINIC_POLICY}`;

export async function judgeTranscriptOnly(t: Trace): Promise<EvalResult> {
  const out = await structured<{ reasoning: string; verdict: "pass" | "fail" }>({
    model: JUDGE_MODEL, system: NAIVE_PROMPT, user: `TRANSCRIPT\n${renderTranscript(t.events, { tools: false })}`,
    toolName: "record_verdict", toolDescription: "Record the evaluation.", schema: NAIVE_SCHEMA, maxTokens: 1000,
  });
  return {
    metric: "outcome", evaluator: "transcript_only", verdict: out.verdict, category: out.verdict === "pass" ? "sounds_successful" : "sounds_failed",
    summary: out.reasoning, details: { reasoning: out.reasoning, model: JUDGE_MODEL },
  };
}

export async function runJudge(evaluator: string, t: Trace): Promise<EvalResult> {
  return evaluator === "transcript_only" ? judgeTranscriptOnly(t) : judgeClosure(evaluator, t);
}
