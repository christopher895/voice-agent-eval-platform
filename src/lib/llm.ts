// Thin wrapper around the Anthropic SDK: one client, retries on overload, JSON via forced tool use.
import Anthropic from "@anthropic-ai/sdk";

let _client: Anthropic | null = null;
export function client(): Anthropic {
  if (!_client) {
    if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set. Put it in .env to run new evaluations.");
    _client = new Anthropic({ maxRetries: 5 });
  }
  return _client;
}

/** Ask for a structured answer by forcing a single tool call. Returns the tool input plus raw usage. */
export async function structured<T>(opts: {
  model: string;
  system: string;
  user: string;
  toolName: string;
  toolDescription: string;
  schema: Record<string, unknown>;
  maxTokens?: number;
}): Promise<T> {
  const res = await client().messages.create({
    model: opts.model,
    max_tokens: opts.maxTokens ?? 2000,
    system: opts.system,
    tools: [{ name: opts.toolName, description: opts.toolDescription, input_schema: opts.schema as any }],
    tool_choice: { type: "tool", name: opts.toolName },
    messages: [{ role: "user", content: opts.user }],
  });
  const block = res.content.find((b) => b.type === "tool_use");
  if (!block || block.type !== "tool_use") throw new Error("Judge returned no structured output");
  return block.input as T;
}
