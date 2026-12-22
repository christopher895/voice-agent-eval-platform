// All model access goes through the Claude Agent SDK, which authenticates with either a logged-in
// Claude Code session (subscription) or ANTHROPIC_API_KEY, whichever the environment provides.
//
// The SDK is built for coding agents, so by default it loads the user's skills, plugins and connected
// MCP servers into every request. Measured on the first probe: ~122k hidden input tokens per call.
// LEAN turns all of that off (~1.5k tokens). An evaluation harness must control what the model sees.
import { createSdkMcpServer, query, tool } from "@anthropic-ai/claude-agent-sdk";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { z } from "zod";

const SESSION_DIR = path.join(os.tmpdir(), "voice-agent-eval-sessions");
fs.mkdirSync(SESSION_DIR, { recursive: true });

const LEAN = {
  tools: [] as string[], // no built-in tools (Bash, Read, ...)
  settingSources: [] as never[], // no user/project settings, hooks or CLAUDE.md
  strictMcpConfig: true, // only the MCP servers we pass
  plugins: [] as never[],
  skills: [] as never[],
  thinking: { type: "disabled" as const },
  cwd: SESSION_DIR,
  env: { ...process.env, ENABLE_CLAUDEAI_MCP_SERVERS: "false", MAX_THINKING_TOKENS: "0" },
};

export type Usage = { in: number; out: number };
function usageOf(m: any): Usage {
  const u = m?.usage ?? {};
  return { in: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), out: u.output_tokens ?? 0 };
}

async function withRetry<T>(fn: () => Promise<T>, tries = 3): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
  }
  throw last;
}

/** Single-shot text completion with no tools. */
export async function complete(opts: { model: string; system: string; prompt: string }): Promise<{ text: string; usage: Usage }> {
  return withRetry(async () => {
    const q = query({ prompt: opts.prompt, options: { ...LEAN, model: opts.model, systemPrompt: opts.system, maxTurns: 1, persistSession: false } as any });
    for await (const m of q) {
      if (m.type === "result") {
        if (m.subtype !== "success") throw new Error(`model call failed: ${m.subtype}`);
        return { text: String((m as any).result ?? "").trim(), usage: usageOf(m) };
      }
    }
    throw new Error("model call returned no result");
  });
}

/** Single-shot call that must return JSON matching `schema`. */
export async function structured<T>(opts: { model: string; system: string; user: string; schema: Record<string, unknown> }): Promise<T> {
  return withRetry(async () => {
    const q = query({
      prompt: opts.user,
      options: { ...LEAN, model: opts.model, systemPrompt: opts.system, maxTurns: 4, persistSession: false, outputFormat: { type: "json_schema", schema: opts.schema } } as any,
    });
    for await (const m of q) {
      if (m.type === "result") {
        if (m.subtype !== "success") throw new Error(`judge call failed: ${m.subtype}`);
        const so = (m as any).structured_output;
        if (so && typeof so === "object") return so as T;
        const text = String((m as any).result ?? "");
        const match = text.match(/\{[\s\S]*\}/);
        if (!match) throw new Error("judge returned no JSON");
        return JSON.parse(match[0]) as T;
      }
    }
    throw new Error("judge call returned no result");
  });
}

// ---------------------------------------------------------------- agent sessions (native tool calling)

type JsonSchemaTool = { name: string; description: string; input_schema: { properties: Record<string, any>; required?: readonly string[] } };

function zodShape(def: JsonSchemaTool) {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const [key, p] of Object.entries(def.input_schema.properties)) {
    let t: z.ZodTypeAny = p.enum ? z.enum(p.enum as [string, ...string[]]) : z.string();
    if (p.description) t = t.describe(p.description);
    if (!(def.input_schema.required ?? []).includes(key)) t = t.optional();
    shape[key] = t;
  }
  return shape;
}

export type AgentStreamEvent =
  | { type: "text"; text: string }
  | { type: "tool_call"; callId: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; callId: string; name: string };

const MCP_PREFIX = "mcp__clinic__";

/** One multi-turn conversation with the agent under test. Each send() is one caller turn; the model may
 *  call tools several times before it finishes speaking. Tool execution is delegated to `execute`. */
export class AgentSession {
  private sessionId: string | undefined;
  private server;
  private toolNames: string[];
  usage: Usage = { in: 0, out: 0 };

  constructor(
    private cfg: { model: string; systemPrompt: string },
    defs: readonly JsonSchemaTool[],
    execute: (name: string, input: Record<string, unknown>) => unknown,
  ) {
    this.toolNames = defs.map((d) => MCP_PREFIX + d.name);
    this.server = createSdkMcpServer({
      name: "clinic",
      alwaysLoad: true,
      tools: defs.map((d) =>
        tool(d.name, d.description, zodShape(d), async (args) => ({ content: [{ type: "text" as const, text: JSON.stringify(execute(d.name, args as Record<string, unknown>)) }] })),
      ),
    });
  }

  async send(text: string, onEvent: (e: AgentStreamEvent) => void): Promise<void> {
    const q = query({
      prompt: text,
      options: {
        ...LEAN, model: this.cfg.model, systemPrompt: this.cfg.systemPrompt, mcpServers: { clinic: this.server },
        allowedTools: this.toolNames, maxTurns: 10, resume: this.sessionId,
      } as any,
    });
    const names = new Map<string, string>();
    for await (const m of q) {
      if (m.type === "system" && (m as any).subtype === "init") this.sessionId = (m as any).session_id;
      else if (m.type === "assistant") {
        for (const b of (m as any).message.content ?? []) {
          if (b.type === "text" && b.text.trim()) onEvent({ type: "text", text: b.text.trim() });
          else if (b.type === "tool_use") {
            const name = String(b.name).replace(MCP_PREFIX, "");
            names.set(b.id, name);
            onEvent({ type: "tool_call", callId: b.id, name, input: b.input ?? {} });
          }
        }
      } else if (m.type === "user") {
        const content = (m as any).message?.content;
        if (Array.isArray(content)) for (const b of content) if (b.type === "tool_result") onEvent({ type: "tool_result", callId: b.tool_use_id, name: names.get(b.tool_use_id) ?? "" });
      } else if (m.type === "result") {
        const u = usageOf(m);
        this.usage.in += u.in;
        this.usage.out += u.out;
        if (m.subtype !== "success" && m.subtype !== "error_max_turns") throw new Error(`agent call failed: ${m.subtype}`);
      }
    }
  }
}
