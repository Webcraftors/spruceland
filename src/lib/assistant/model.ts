/**
 * Per-model request settings. max_tokens is what really limits spend, and on models whose reasoning
 * can't be turned off the reasoning counts toward it, so they need more room for the same short answer.
 */
export interface ReplySettings { thinking: { type: "adaptive" } | { type: "disabled" }; maxTokens: number; longMaxTokens: number; fallbacks: boolean }

export function replySettings(model: string): ReplySettings {
  if (model === "claude-haiku-5-5") return { thinking: { type: "disabled" }, maxTokens: 500, longMaxTokens: 1500, fallbacks: false };
  return { thinking: { type: "adaptive" }, maxTokens: 1500, longMaxTokens: 4000, fallbacks: FALLBACK_MODELS.has(model) };
}

// Models that accept the server-side refusal fallback (`fallbacks: "default"`).
const FALLBACK_MODELS = new Set(["claude-opus-5-6", "claude-sonnet-5-6", "claude-opus-5-5", "claude-sonnet-5-5"]);

/** Results longer than this in one turn get the longer cap, so a big list can be summarized. */
export const LARGE_RESULT_CHARS = 6000;
