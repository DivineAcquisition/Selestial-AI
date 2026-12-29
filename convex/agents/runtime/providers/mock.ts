/**
 * A scripted provider for tests: no network, no key. Tests set `mockAgentLLM.script`, one entry per model turn,
 * and read `mockAgentLLM.seen` to check what the model was shown.
 */
import type { LLMMessage, LLMProvider, LLMReply, LLMRequest } from "../provider";

export type MockTurn = { text?: string; toolCalls?: { name: string; input: unknown }[]; stop?: "refusal" | "max_tokens"; error?: string; usage?: { inputTokens: number; outputTokens: number } };

export const mockAgentLLM: {
  script: MockTurn[];
  seen: { system: string; messages: LLMMessage[]; tools: string[] }[];
  /**
   * Answers a turn from what the model was shown, for tests where several agents take turns in an order the test does not
   * fix. Asked before the script; nothing returned falls back to it.
   */
  respond?: (request: Pick<LLMRequest, "system" | "messages" | "tools">) => MockTurn | undefined;
} = { script: [], seen: [] };

let counter = 0;

export function resetMockAgentLLM(script: MockTurn[] = []): void {
  mockAgentLLM.script = script;
  mockAgentLLM.seen = [];
  mockAgentLLM.respond = undefined;
}

export function mockProvider(): LLMProvider {
  return {
    name: "mock",
    model: "mock-agent",
    rates: { inputPerMTok: 3, outputPerMTok: 15 },
    async chat(request): Promise<LLMReply> {
      mockAgentLLM.seen.push({ system: request.system, messages: structuredClone(request.messages), tools: request.tools.map((tool) => tool.name) });
      const turn = mockAgentLLM.respond?.(request) ?? mockAgentLLM.script.shift() ?? { text: "Done." };
      if (turn.error) throw new Error(turn.error);
      const toolCalls = (turn.toolCalls ?? []).map((call) => ({ id: `mock_${++counter}`, name: call.name, input: call.input }));
      if (turn.text && request.onText) request.onText(turn.text);
      return {
        stop: turn.stop ?? (toolCalls.length ? "tool_use" : "end"),
        text: turn.text ?? "",
        toolCalls,
        usage: turn.usage ?? { inputTokens: 1000, outputTokens: 100 },
        model: "mock-agent",
      };
    },
  };
}
