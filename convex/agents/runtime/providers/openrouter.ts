/**
 * The OpenRouter adapter (https://openrouter.ai/docs/api-reference/chat-completion). OpenRouter speaks the OpenAI
 * chat-completions format, so the runtime's neutral messages are translated to it and back. Requests ask OpenRouter
 * to use only providers that do not collect data (`data_collection: "deny"`), as company chat does (lib/ai/openrouter.ts).
 *
 * Model ids are OpenRouter's ("anthropic/claude-sonnet-5.5"). The registry's Anthropic ids ("claude-sonnet-5-5") are
 * translated by `openRouterModelId`, so the router's per-level choice still applies through OpenRouter.
 */
import { boundCompletion } from "../../../lib/aiBudget/bounds";
import type { PaidAi } from "../../../lib/aiBudget/paid";
import { completionCost } from "../../../lib/aiBudget/settle";
import { openRouterMaxPrice } from "../../../lib/aiBudget/tariffs";
import { openRouterModelId } from "../../../lib/ai/claude";
import { AiError } from "../../../lib/ai/errors";
import { providerFetch, readJson } from "../../../lib/ai/http";
import { ProviderError, type ImageRef, type LLMMessage, type LLMProvider, type LLMReply, type LLMRequest } from "../provider";

type Options = { spend: PaidAi; apiKey: string; model: string; timeoutMs: number; rates: LLMProvider["rates"] };

type Part = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } } | { type: "file"; file: { filename: string; file_data: string } };
type OpenAiMessage =
  | { role: "system"; content: string | { type: "text"; text: string; cache_control: { type: "ephemeral" } }[] }
  | { role: "user"; content: string | Part[] }
  | { role: "assistant"; content: string | null; tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[] }
  | { role: "tool"; tool_call_id: string; content: string };

type Completion = {
  model?: string;
  choices?: { finish_reason?: string | null; message?: { content?: string | null; refusal?: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[] } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number } };
  error?: { message?: string; code?: number | string };
};

export { openRouterModelId };

const MEDIA_TYPES: readonly string[] = ["image/jpeg", "image/png", "image/gif", "image/webp"];
const fromBase64 = (data: string) => new TextDecoder().decode(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));

/** Pictures, PDFs (as files) and a text or Word file as its text, marked as an attached document. */
function imageParts(images: ImageRef[] | undefined): Part[] {
  return (images ?? []).flatMap((image): Part[] => {
    if (!("data" in image)) return [];
    if (MEDIA_TYPES.includes(image.mediaType)) return [{ type: "image_url", image_url: { url: `data:${image.mediaType};base64,${image.data}` } }];
    if (image.mediaType === "application/pdf") return [{ type: "file", file: { filename: "document.pdf", file_data: `data:application/pdf;base64,${image.data}` } }];
    if (image.mediaType === "text/plain") return [{ type: "text", text: `<attached_document>\n${fromBase64(image.data)}\n</attached_document>` }];
    return [];
  });
}

/** `cached`: marks the instructions, and the tools before them, for the prompt cache, so the later turns of a run read them at a tenth of the price. */
export function toOpenRouterMessages(system: string, messages: LLMMessage[], cached = false): OpenAiMessage[] {
  const out: OpenAiMessage[] = [{ role: "system", content: cached ? [{ type: "text", text: system, cache_control: { type: "ephemeral" } }] : system }];
  for (const message of messages) {
    if (message.role === "user") {
      const pictures = imageParts(message.images);
      out.push({ role: "user", content: pictures.length ? [...pictures, { type: "text", text: message.text }] : message.text });
    } else if (message.role === "assistant") {
      const calls = message.toolCalls.map((call) => ({ id: call.id, type: "function" as const, function: { name: call.name, arguments: JSON.stringify(call.input ?? {}) } }));
      out.push({ role: "assistant", content: message.text || null, ...(calls.length ? { tool_calls: calls } : {}) });
    } else {
      // A tool message carries text only: pictures a tool returned follow as one user message.
      const pictures: Part[] = [];
      for (const result of message.results) {
        out.push({ role: "tool", tool_call_id: result.id, content: result.isError ? `Error: ${result.content}` : result.content });
        pictures.push(...imageParts(result.images));
      }
      if (pictures.length) out.push({ role: "user", content: [{ type: "text", text: "Pictures from the tool results above:" }, ...pictures] });
    }
  }
  return out;
}

export function fromOpenRouter(body: Completion, fallbackModel: string): LLMReply {
  const choice = body.choices?.[0];
  if (!choice?.message) throw new ProviderError(body.error?.message ? `The model provider had a problem: ${body.error.message.slice(0, 200)}` : "The model returned no answer.", true);
  const text = choice.message.content ?? "";
  const cutOff = choice.finish_reason === "length";
  const toolCalls = (choice.message.tool_calls ?? []).map((call) => {
    let input: unknown;
    try {
      input = JSON.parse(call.function.arguments || "{}");
    } catch {
      // Cut off at the length limit: the run is told so and asks again (loop.ts). The provider isn't down.
      if (cutOff) return { id: call.id, name: call.function.name, input: {} };
      // Fails closed: an action whose input can't be read is never carried out.
      throw new ProviderError("The model's action could not be read, so it was not carried out.", true);
    }
    return { id: call.id, name: call.function.name, input };
  });
  const finish = choice.finish_reason ?? "stop";
  const stop: LLMReply["stop"] = finish === "content_filter" || choice.message.refusal ? "refusal" : finish === "length" ? "max_tokens" : toolCalls.length ? "tool_use" : "end";
  return { stop, text, toolCalls, usage: { inputTokens: body.usage?.prompt_tokens ?? 0, outputTokens: body.usage?.completion_tokens ?? 0, ...cacheUsage(body.usage?.prompt_tokens_details) }, model: `openrouter:${body.model ?? fallbackModel}` };
}

/** The cached part of the prompt, only when OpenRouter reports it: an absent count stays absent rather than zero. */
function cacheUsage(details: { cached_tokens?: number; cache_write_tokens?: number } | undefined) {
  return {
    ...(details?.cached_tokens !== undefined ? { cacheReadTokens: details.cached_tokens } : {}),
    ...(details?.cache_write_tokens !== undefined ? { cacheWriteTokens: details.cache_write_tokens } : {}),
  };
}

export function openRouterProvider(options: Options): LLMProvider {
  return {
    name: "openrouter",
    model: options.model,
    rates: options.rates,
    async chat(request: LLMRequest): Promise<LLMReply> {
      const cap = openRouterMaxPrice(options.model);
      const body = {
        model: options.model,
        // Anthropic's models cache only what is marked, as its own adapter does (anthropic.ts).
        messages: toOpenRouterMessages(request.system, request.messages, options.model.startsWith("anthropic/")),
        ...(request.tools.length ? { tools: request.tools.map((tool) => ({ type: "function", function: { name: tool.name, description: tool.description, parameters: tool.input_schema } })), tool_choice: "auto" } : {}),
        max_tokens: request.maxTokens,
        // Only hosts that keep no data, at the price on record: OpenRouter refuses a dearer one itself (lib/aiBudget/tariffs.ts).
        provider: { data_collection: "deny", ...(cap ? { max_price: cap } : {}) },
      };
      try {
        const response = await providerFetch("openrouter", "https://openrouter.ai/api/v1/chat/completions", {
          charge: { spend: options.spend, bound: boundCompletion(body, Date.now()), cost: (answer) => completionCost(options.model, answer) },
          method: "POST",
          timeoutMs: options.timeoutMs,
          signal: request.signal,
          headers: { Authorization: `Bearer ${options.apiKey}`, "Content-Type": "application/json", "X-Title": "Selestial" },
          body: JSON.stringify(body),
        });
        const reply = fromOpenRouter(await readJson<Completion>(response), options.model);
        if (reply.text && request.onText) request.onText(reply.text);
        return reply;
      } catch (error) {
        if (error instanceof ProviderError) throw error;
        if (error instanceof AiError) {
          if (error.kind === "cancelled") throw new ProviderError("Stopped.", false);
          if (error.kind === "business_refusal") throw new ProviderError(error.words, true);
          if (error.kind === "budget") throw new ProviderError(error.words, false);
          if (error.kind === "not_configured" || error.status === 401 || error.status === 403) throw new ProviderError("The model provider refused the key.", false);
          if (error.kind === "rejected_input") throw new ProviderError("The model could not take this request.", false);
          // A model call writes nothing, so a lost answer may be asked again.
          throw new ProviderError("The model provider is busy or unreachable.", true);
        }
        throw new ProviderError("The model's answer was interrupted.", true);
      }
    },
  };
}
