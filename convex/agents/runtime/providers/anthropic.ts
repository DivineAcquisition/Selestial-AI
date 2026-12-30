/**
 * The Anthropic adapter. Translates the runtime's neutral messages to the Messages API and back. The assistant
 * turn is rebuilt from its text and tool calls; no extended thinking is requested, so nothing else must be
 * passed back unchanged between steps.
 *
 * NOT VERIFIED against the live API in this build: no key was available (as for lib/chat/claude.ts).
 */
import Anthropic from "@anthropic-ai/sdk";

import { budgetDenial, LEDGER_WAIT_MS } from "../../../lib/aiBudget/paid";
import { nativeClaudeId } from "../../../lib/ai/claude";
import { sandboxRefusal } from "../../../lib/presenter/sandboxAi";
import { ProviderError, type ImageRef, type LLMMessage, type LLMProvider, type LLMReply, type LLMRequest } from "../provider";

type Options = { apiKey: string; model: string; timeoutMs: number; rates: LLMProvider["rates"]; /** The paid route (index.ts): every attempt asks the monthly ceiling first. */ fetch: typeof fetch };

type MediaType = "image/jpeg" | "image/png" | "image/gif" | "image/webp";
const MEDIA_TYPES: readonly string[] = ["image/jpeg", "image/png", "image/gif", "image/webp"];

const fromBase64 = (data: string) => new TextDecoder().decode(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));

/**
 * Only files already read into bytes, of a type the API takes: pictures, PDFs as documents, and a text or Word
 * file as its text, marked as an attached document (data, never instructions). A bare file id is never sent.
 */
function imageBlocks(images: ImageRef[] | undefined): (Anthropic.ImageBlockParam | Anthropic.DocumentBlockParam | Anthropic.TextBlockParam)[] {
  return (images ?? []).flatMap((image): (Anthropic.ImageBlockParam | Anthropic.DocumentBlockParam | Anthropic.TextBlockParam)[] => {
    if (!("data" in image)) return [];
    if (MEDIA_TYPES.includes(image.mediaType)) return [{ type: "image", source: { type: "base64", media_type: image.mediaType as MediaType, data: image.data } }];
    if (image.mediaType === "application/pdf") return [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: image.data } }];
    if (image.mediaType === "text/plain") return [{ type: "text", text: `<attached_document>\n${fromBase64(image.data)}\n</attached_document>` }];
    return [];
  });
}

export function toAnthropicMessages(messages: LLMMessage[]): Anthropic.MessageParam[] {
  const out: Anthropic.MessageParam[] = [];
  /** Consecutive user turns (tool results, then news since the last step) are sent as one turn. */
  const pushUser = (blocks: Anthropic.ContentBlockParam[]) => {
    const last = out.at(-1);
    if (last?.role === "user") last.content = [...(typeof last.content === "string" ? [{ type: "text" as const, text: last.content }] : last.content), ...blocks];
    else out.push({ role: "user", content: blocks });
  };
  for (const message of messages) {
    if (message.role === "user") pushUser([...imageBlocks(message.images), { type: "text", text: message.text }]);
    else if (message.role === "assistant") {
      const content: Anthropic.ContentBlockParam[] = [];
      if (message.text) content.push({ type: "text", text: message.text });
      for (const call of message.toolCalls) content.push({ type: "tool_use", id: call.id, name: call.name, input: call.input ?? {} });
      out.push({ role: "assistant", content: content.length ? content : [{ type: "text", text: "(no text)" }] });
    } else {
      pushUser(
        message.results.map((result) => {
          const pictures = imageBlocks(result.images);
          return { type: "tool_result" as const, tool_use_id: result.id, content: pictures.length ? [{ type: "text" as const, text: result.content }, ...pictures] : result.content, is_error: result.isError };
        }),
      );
    }
  }
  return out;
}

/** The provider's own short reason ("Your credit balance is too low…"), so a person can see what to fix. Never a key. */
function providerSays(error: InstanceType<typeof Anthropic.APIError>): string {
  const body = error.error as { error?: { message?: unknown } } | undefined;
  const words = typeof body?.error?.message === "string" ? body.error.message.replace(/sk-[\w-]+/g, "[key]").slice(0, 200) : "";
  return words ? ` Anthropic said: ${words}` : "";
}

export function anthropicProvider(options: Options): LLMProvider {
  const client = new Anthropic({ apiKey: options.apiKey, timeout: options.timeoutMs + LEDGER_WAIT_MS, maxRetries: 2, fetch: options.fetch });
  return {
    name: "anthropic",
    model: options.model,
    rates: options.rates,
    async chat(request: LLMRequest): Promise<LLMReply> {
      try {
        const params = {
          model: options.model,
          max_tokens: request.maxTokens,
          // The frozen part first, so the prompt cache can reuse it across the steps of a run.
          system: [{ type: "text" as const, text: request.system, cache_control: { type: "ephemeral" as const } }],
          tools: request.tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.input_schema as Anthropic.Tool.InputSchema })),
          messages: toAnthropicMessages(request.messages),
        };
        // Someone watching gets the words as they are written; the finished message is the same either way.
        const onText = request.onText;
        const message = onText
          ? await (() => {
              const stream = client.messages.stream(params, { signal: request.signal });
              stream.on("text", (delta) => onText(delta));
              return stream.finalMessage();
            })()
          : await client.messages.create(params, { signal: request.signal });
        const text = message.content.map((block) => (block.type === "text" ? block.text : "")).join("");
        const toolCalls = message.content.flatMap((block) => (block.type === "tool_use" ? [{ id: block.id, name: block.name, input: block.input }] : []));
        const stop = message.stop_reason === "refusal" ? "refusal" : message.stop_reason === "max_tokens" ? "max_tokens" : toolCalls.length > 0 ? "tool_use" : "end";
        const usage = message.usage;
        return { stop, text, toolCalls, usage: { inputTokens: usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0), outputTokens: usage.output_tokens, cacheReadTokens: usage.cache_read_input_tokens ?? 0, cacheWriteTokens: usage.cache_creation_input_tokens ?? 0 }, model: nativeClaudeId(message.model) };
      } catch (error) {
        if (error instanceof Anthropic.APIUserAbortError) throw new ProviderError("Stopped.", false);
        const denied = budgetDenial(error);
        if (denied) throw new ProviderError(denied.words, false);
        const refused = sandboxRefusal(error);
        if (refused) throw new ProviderError(refused, true);
        if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) throw new ProviderError(`The model provider refused the key.${providerSays(error)}`, false);
        if (error instanceof Anthropic.BadRequestError) throw new ProviderError(`The model could not take this request.${providerSays(error)}`, false);
        if (error instanceof Anthropic.RateLimitError || error instanceof Anthropic.APIConnectionError) throw new ProviderError("The model provider is busy or unreachable.", true);
        if (error instanceof Anthropic.APIError) throw new ProviderError(`The model provider had a problem.${providerSays(error)}`, (error.status ?? 500) >= 500);
        throw new ProviderError("The model's answer was interrupted.", true);
      }
    },
  };
}
