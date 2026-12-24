import { describe, expect, it } from "vitest";

import { freshNews, seenAfter } from "@/components/app/agent-news";
import type { Described } from "../../../convex/lib/eventWords";

const event = (id: string, at: number, agent: string | null = "dispatch", extra: Partial<Described> = {}) => ({ id, at, type: "x", described: true, text: id, actor: { kind: agent ? "agent" : "member", label: agent ?? "Rae", agent }, ref: { kind: "task", id }, ...extra }) as unknown as Described;
const all = () => true;

describe("what the dock says out loud", () => {
  it("says nothing for what was there when the page opened", () => {
    expect(freshNews(null, [event("a", 1)], all)).toEqual([]);
  });

  it("says a new event once", () => {
    const first = seenAfter(null, [event("a", 1)]);
    const list = [event("b", 2), event("a", 1)];
    expect(freshNews(first, list, all).map((row) => row.id)).toEqual(["b"]);
    expect(freshNews(seenAfter(first, list), list, all)).toEqual([]);
  });

  it("stays quiet about older rows from a longer list, people, unreadable events and agents outside the plan", () => {
    const seen = seenAfter(null, [event("a", 10)]);
    const list = [event("old", 5), event("person", 12, null), event("vague", 12, "sales", { described: false }), event("noref", 12, "sales", { ref: null }), event("locked", 12, "marketing"), event("ok", 12)];
    expect(freshNews(seen, list, (agent) => agent !== "marketing").map((row) => row.id)).toEqual(["ok"]);
  });

  it("puts a burst newest first, so one line can speak for all of it", () => {
    const seen = seenAfter(null, []);
    expect(freshNews(seen, [event("a", 1), event("c", 3), event("b", 2)], all).map((row) => row.id)).toEqual(["c", "b", "a"]);
  });
});
