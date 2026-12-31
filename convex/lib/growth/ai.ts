/**
 * The Growth AI call (docs/growth/00-architecture.md, "AI authority"). The model sees the rules, the approved
 * knowledge (with ids) and the conversation as quoted data; it returns a structured decision. Everything it writes
 * is checked again by lib/growth/aiGuard.ts before anything is queued. No hidden reasoning is stored: only the
 * decision, a one-line summary for the team, the references and the usage.
 */
import Anthropic from "@anthropic-ai/sdk";

import type { PaidAi } from "../aiBudget/paid";
import type { ModelEntry } from "../ai/registry";
import { AI_RULES, AI_SCHEMA, cleanAnswer, type AiAnswer } from "./aiGuard";
import { claudeClient, claudeKey } from "../ai/claude";

export type KnowledgeItem = { id: string; kind: string; title: string; body: string; url: string | null };
export type Turn = { from: "them" | "selestial"; channel: string; text: string };

export function promptOf(input: { knowledge: KnowledgeItem[]; turns: Turn[]; tone: string; senderName: string; channel: "sms" | "email"; mode: "reply" | "draft"; context: string[] }): string {
  const knowledge = input.knowledge.map((k) => `[${k.id}] (${k.kind}) ${k.title}: ${k.body}${k.url ? ` Link: ${k.url}` : ""}`).join("\n");
  // The conversation is quoted data: escaped so it can't close the block it sits in.
  const turns = input.turns.map((t) => `${t.from === "them" ? "PROSPECT" : "SELESTIAL"} (${t.channel}): ${t.text.replace(/<\/?conversation>/gi, "").slice(0, 1500)}`).join("\n");
  return [
    `Tone: ${input.tone}`,
    `You write as ${input.senderName}. Channel for the reply: ${input.channel === "sms" ? "text message" : "email"}.`,
    input.mode === "draft" ? "A person will review this draft before anything is sent." : "If you reply, it may be sent automatically after checks.",
    `Known about this prospect:\n${input.context.map((c) => `- ${c}`).join("\n") || "- nothing yet"}`,
    `Approved knowledge (the only facts, offers, terms and links you may use):\n${knowledge || "(none approved yet: escalate anything that needs a fact)"}`,
    `<conversation>\n${turns}\n</conversation>`,
    "Decide and write the reply to the PROSPECT's latest message.",
  ].join("\n\n");
}

export type ModelResult = { answer: AiAnswer; inputTokens: number; outputTokens: number; model: string };

export async function callModel(spend: PaidAi, model: ModelEntry, prompt: string): Promise<ModelResult> {
  const apiKey = claudeKey();
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY isn't set");
  const client = claudeClient({ apiKey, timeout: model.timeoutMs, maxRetries: 1, spend });
  const response = await client.beta.messages.create({
    model: model.model,
    max_tokens: 1500,
    output_config: { effort: "low", format: { type: "json_schema", schema: AI_SCHEMA as unknown as Record<string, unknown> } },
    system: AI_RULES,
    messages: [{ role: "user", content: prompt }],
  } as Parameters<typeof client.beta.messages.create>[0]);
  const message = response as Anthropic.Beta.BetaMessage;
  if (message.stop_reason !== "end_turn") throw new Error("The model didn't finish.");
  const text = message.content.map((block) => (block.type === "text" ? block.text : "")).join("");
  return { answer: cleanAnswer(JSON.parse(text)), inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens, model: model.model };
}

/** Estimated cost in units of $0.0001, from the registry's published rates. Null when a rate is unknown: an unknown cost is never counted as zero. */
export function costUnits(model: ModelEntry, inputTokens: number, outputTokens: number): number | null {
  const { inputPerMTok, outputPerMTok } = model.rates;
  if ((inputTokens > 0 && inputPerMTok == null) || (outputTokens > 0 && outputPerMTok == null)) return null;
  return Math.round(((inputTokens * (inputPerMTok ?? 0) + outputTokens * (outputPerMTok ?? 0)) / 1_000_000) * 10_000);
}
