/**
 * The one call that searches the web, through Anthropic's web search tool: research briefs for Services, a company's website
 * before a sales call, and the public lookups Grok can't be given a limit for (convex/grokResearch.ts). It returns the
 * model's text and every page the search actually retrieved; the caller screens the claims against those pages. At most 5
 * searches, the limit a brief's credit rate covers.
 *
 * What one request sets aside is its worst case, ten rounds of the whole context (lib/aiBudget/bounds.ts): about $26 on the
 * usual model and $7 on the smaller one, for a few minutes. `searchModel` picks the smaller when only that fits.
 */
import Anthropic from "@anthropic-ai/sdk";

import { budgetDenial, noSpend } from "../aiBudget/paid";
import { messagesCost } from "../aiBudget/settle";
import { REGISTRY, resolve, type ModelEntry } from "../ai/registry";
import type { FoundPage } from "./research";
import { RESEARCH_RULES } from "./research";
import type { UsageMeter } from "../ai/meter";
import { claudeClient, claudeKey, claudeRoute } from "../ai/claude";

export class ResearchError extends Error {}

/**
 * Room, in millionths of a dollar, that a search on the usual model needs: its $26, and $10 more, because if its answer is
 * lost the $26 stays set aside and the company still has a month to work in.
 */
const USUAL_NEEDS = 36_000_000;
/** The model a search runs on: the usual one, or the smaller one when the company's month has no room to set the usual one aside. */
export const searchModel = (leftMicros: number): ModelEntry => (leftMicros >= USUAL_NEEDS ? REGISTRY.chat.primary : REGISTRY.classify.primary);

type Found = { text: string; pages: FoundPage[]; usage: { inputTokens: number; outputTokens: number }; searches: number; costMicros: number; model: string };

export async function searchAndWrite(input: { question: string; geography: string; service: string | null; maxSearches?: number; model?: ModelEntry }, meter?: UsageMeter): Promise<Found> {
  const user = [`Question: ${input.question}`, `Where: ${input.geography || "not given"}`, input.service ? `The company's service in question:\n${input.service}` : null].filter(Boolean).join("\n\n");
  return searchWeb({ system: RESEARCH_RULES, user, ...(input.maxSearches ? { maxSearches: input.maxSearches } : {}), ...(input.model ? { model: input.model } : {}) }, meter);
}

export async function searchWeb(input: { system: string; user: string; maxSearches?: number; domains?: string[]; excludeDomains?: string[]; model?: ModelEntry }, meter?: UsageMeter): Promise<Found> {
  const resolved = resolve("chat");
  if (!resolved.ready) throw new ResearchError("Web research isn't available right now: no AI model is connected.");
  const apiKey = claudeKey();
  // The search is Anthropic's own, so it needs Anthropic's own endpoint.
  if (!apiKey || claudeRoute() !== "anthropic") throw new ResearchError("Web research isn't available right now.");
  const chosen = input.model ?? resolved.model;
  const client = claudeClient({ apiKey, timeout: 180_000, /* Each try sets the whole worst case aside again. */ maxRetries: 0, fetch: meter?.fetch, spend: meter?.spend ?? noSpend });
  const user = input.user;
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: user }];
  const pages = new Map<string, FoundPage>();
  let text = "";
  let inputTokens = 0;
  let outputTokens = 0;
  let model = chosen.model;
  let searches = 0;
  let costMicros = 0;
  // The server may pause a long search turn; continuing it is the same request, not a new search budget.
  for (let turn = 0; turn < 4; turn += 1) {
    let response: Anthropic.Message;
    try {
      response = await client.messages.create({
        model: chosen.model,
        max_tokens: 8000,
        system: input.system,
        tools: [{ type: "web_search_20260209", name: "web_search", max_uses: Math.min(5, input.maxSearches ?? 5), ...(input.domains?.length ? { allowed_domains: input.domains } : input.excludeDomains?.length ? { blocked_domains: input.excludeDomains } : {}) }],
        messages,
      });
    } catch (error) {
      const denied = budgetDenial(error);
      if (denied) throw new ResearchError(denied.words);
      if (error instanceof Anthropic.RateLimitError) throw new ResearchError("The model is busy right now. Try again in a few minutes.");
      if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) throw new ResearchError("Web research isn't available right now.");
      throw new ResearchError("The research could not be finished. Nothing was charged.");
    }
    inputTokens += response.usage.input_tokens;
    outputTokens += response.usage.output_tokens;
    searches += response.usage.server_tool_use?.web_search_requests ?? 0;
    costMicros += messagesCost("anthropic", chosen.model, response)?.micros ?? 0;
    model = response.model;
    for (const block of response.content) {
      if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
        for (const result of block.content) if (!pages.has(result.url)) pages.set(result.url, { url: result.url, title: result.title ?? null, pageAge: result.page_age ?? null });
      }
      if (block.type === "text") {
        text += block.text;
        for (const citation of block.citations ?? []) {
          if (citation.type === "web_search_result_location" && !pages.has(citation.url)) pages.set(citation.url, { url: citation.url, title: citation.title ?? null, pageAge: null });
        }
      }
    }
    if (response.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: response.content });
      continue;
    }
    if (response.stop_reason === "refusal") throw new ResearchError("The model declined this research request.");
    break;
  }
  return { text, pages: [...pages.values()], usage: { inputTokens, outputTokens }, searches, costMicros, model };
}
