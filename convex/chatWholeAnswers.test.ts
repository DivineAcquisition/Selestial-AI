/**
 * What the AI is told about a busy company is whole, or says that it isn't. A result used to be cut at a length, in the middle
 * of a record, with nothing to say so: asked about a week of 90 visits, it answered from the first 40.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, dispatchPlace, drainScheduled, HOUR, JOB_START, NOW, start } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import { mockChat, type MockTurn } from "./lib/chat/model";
import { fitTranscript } from "./agents/runtime/loop";
import type { LLMMessage } from "./agents/runtime/provider";
import { fitJson } from "./lib/chat/fit";

const VISITS = 90;
let keys = 0;

async function busy() {
  const t = start();
  const { as, companyId } = await company(t, "owner", "Elm Cleaning");
  billing.seed(companyId, { plan: "expand", grant: 1000 });
  await t.action(internal.billing.syncCompany, { companyId });
  const place = await dispatchPlace(as, companyId);
  // Three days of thirty visits, none with a cleaner: every one of them is something the Owner has to know about.
  await t.run(async (ctx) => {
    const first = await ctx.db.insert("jobs", { companyId, ...place, serviceType: "Recurring standard clean with inside windows", scope: "Standard", requiredSkills: [], createdAt: NOW, status: "scheduled", startsAt: JOB_START, endsAt: JOB_START + 2 * HOUR, requiredCrew: 2, priceCents: 18_500 } as never);
    const { _id, _creationTime, ...row } = (await ctx.db.get(first))!;
    for (let i = 1; i < VISITS; i += 1) await ctx.db.insert("jobs", { ...row, startsAt: JOB_START + Math.floor(i / 30) * 24 * HOUR + (i % 30) * 60_000, endsAt: JOB_START + Math.floor(i / 30) * 24 * HOUR + 2 * HOUR });
  });
  /** What the model was told by its tool. */
  const told = async (tool: string, input: Record<string, unknown>) => {
    mockChat.script = [{ toolCalls: [{ name: tool, input }] }, { text: "Done." }] satisfies MockTurn[];
    mockChat.seen = [];
    await as.mutation(api.chat.send, { companyId, text: "Please.", clientKey: `whole-${(keys += 1)}` });
    for (let i = 0; i < 6; i += 1) await drainScheduled(t);
    const content = mockChat.seen.at(-1)!.messages.at(-1)!.content as { content: string }[];
    return content[0].content;
  };
  return { t, companyId, customerId: place.customerId, told };
}

describe("what the AI is told about a busy company", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    process.env.CHAT_MODEL = "mock";
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.CHAT_MODEL;
    mockChat.script = [];
  });

  it("says how many cases there are, not how many it lists", async () => {
    const s = await busy();
    await s.t.run(async (ctx) => {
      for (let i = 0; i < 55; i += 1) {
        const shared = { companyId: s.companyId, key: `many-${i}`, title: `Case ${i}`, happened: "Reported.", doing: "Looking.", areas: [], dueAt: NOW + HOUR, revision: 1, createdAt: NOW, updatedAt: NOW };
        await ctx.db.insert("qualityCases", { ...shared, stage: "investigating", origin: "owner_report", cleanerIds: [], urgency: "normal", restricted: false });
        await ctx.db.insert("retentionCases", { ...shared, kind: "recovery", status: "needs_attention", customerId: s.customerId, segment: "residential_recurring", origin: "staff" });
      }
    });
    for (const tool of ["list_quality_cases", "list_retention_cases"]) {
      const answer = JSON.parse(await s.told(tool, {})) as { summary: string; result: { listed: string; cases: unknown[] } };
      expect(answer.summary, tool).toMatch(/^55 open/);
      expect(answer.result.cases.length, tool).toBeLessThan(55);
      expect(answer.result.listed, tool).toContain("of 55");
    }
  });

  it("counts every visit, day by day, and says when the list itself is only part", async () => {
    const s = await busy();
    const text = await s.told("list_jobs", { from: "2027-03-01", to: "2027-03-08" });
    const answer = JSON.parse(text) as { summary: string; notWhole?: string; result: { notWhole?: string; days: { visits: number; uncovered: number }[]; visits: unknown[] } };
    expect(answer.summary).toContain(`${VISITS} visits`);
    expect(answer.result.days.map((day) => [day.visits, day.uncovered])).toEqual([[30, 30], [30, 30], [30, 30]]);
    if (answer.result.visits.length < VISITS) expect(JSON.stringify(answer)).toContain(`visits: ${answer.result.visits.length} of ${VISITS}`);
  });
});

describe("a result made to fit", () => {
  const visits = (n: number) => Array.from({ length: n }, (_, i) => ({ jobId: `j${i}`, customer: `Client ${i}`, note: "Ring twice and use the side gate." }));

  it("is left alone when it fits", () => {
    expect(fitJson({ visits: visits(3) }, 10_000)).toBe(JSON.stringify({ visits: visits(3) }));
  });

  it("keeps whole records, and says first how many are left out", () => {
    const text = fitJson({ status: "done", summary: "400 visits", result: { days: [1, 2, 3], visits: visits(400) } }, 6_000);
    expect(text.length).toBeLessThanOrEqual(6_000);
    const fitted = JSON.parse(text) as { notWhole: string; result: { days: number[]; visits: { note: string }[] } };
    expect(text.startsWith('{"notWhole"')).toBe(true);
    expect(fitted.notWhole).toContain(`visits: ${fitted.result.visits.length} of 400`);
    expect(fitted.result.days).toEqual([1, 2, 3]);
    expect(fitted.result.visits.length).toBeGreaterThan(30);
    expect(fitted.result.visits.every((row) => row.note.endsWith("gate."))).toBe(true);
  });

  it("shortens a long text when there is no list to shorten, and says so", () => {
    const text = fitJson({ result: { title: "Agreement", text: "a".repeat(30_000) } }, 8_000);
    expect(text.length).toBeLessThanOrEqual(8_000);
    expect(JSON.parse(text)).toMatchObject({ notWhole: expect.stringContaining("text"), result: { title: "Agreement" } });
  });

  it("stays readable whatever it is given", () => {
    for (const value of ["x".repeat(9_000), Array.from({ length: 900 }, (_, i) => i), { a: { b: { c: visits(90), d: "é\"\n".repeat(2_000) } } }, null]) {
      const text = fitJson(value, 1_000);
      expect(text.length).toBeLessThanOrEqual(1_000);
      expect(() => JSON.parse(text)).not.toThrow();
    }
  });
});

describe("a long draft", () => {
  it("is read whole, so a new version never loses its end", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    process.env.CHAT_MODEL = "mock";
    const s = await busy();
    const content = `# Training guide\n\n${"Dust from the top down. ".repeat(3_000)}\n\nTHE LAST LINE`;
    const saved = JSON.parse(await s.told("save_draft", { title: "Training guide", kind: "sop", content })) as { result: { artifactId: string } };
    const read = await s.told("read_draft", { artifactId: saved.result.artifactId });
    expect(read).toContain("THE LAST LINE");
    expect(read).not.toContain("notWhole");
    vi.useRealTimers();
    delete process.env.CHAT_MODEL;
  });
});

describe("a long run's kept conversation", () => {
  const exchange = (i: number, chars: number): LLMMessage[] => [
    { role: "assistant", text: `Step ${i}`, toolCalls: [{ id: `c${i}`, name: "read", input: {} }] },
    { role: "tool", results: [{ id: `c${i}`, content: JSON.stringify({ rows: Array.from({ length: Math.ceil(chars / 60) }, (_, n) => ({ n, note: "Ring twice and use the side gate, please." })) }), isError: false }] },
  ];
  const paired = (messages: LLMMessage[]) => messages.every((message, i) => {
    const before = messages[i - 1];
    return message.role !== "tool" || (before?.role === "assistant" && message.results.every((result) => before.toolCalls.some((call) => call.id === result.id)));
  });

  it("shortens the oldest results first, and leaves what it works from now whole", () => {
    const messages: LLMMessage[] = [{ role: "user", text: "Goal" }, ...Array.from({ length: 8 }, (_, i) => exchange(i, 100_000)).flat()];
    const kept = JSON.parse(fitTranscript(messages)) as LLMMessage[];
    expect(JSON.stringify(kept).length).toBeLessThanOrEqual(600_000);
    expect(kept).toHaveLength(messages.length);
    expect(kept.at(-1)).toEqual(messages.at(-1));
    expect(JSON.stringify(kept[2])).toContain("notWhole");
  });

  it("leaves out whole exchanges, never a call without its result", () => {
    const messages: LLMMessage[] = [{ role: "user", text: "Goal" }, ...Array.from({ length: 900 }, (_, i) => exchange(i, 900)).flat()];
    const kept = JSON.parse(fitTranscript(messages)) as LLMMessage[];
    expect(JSON.stringify(kept).length).toBeLessThanOrEqual(600_000);
    expect(kept[0]).toEqual(messages[0]);
    expect(kept.length).toBeLessThan(messages.length);
    expect(paired(kept)).toBe(true);
  });
});
