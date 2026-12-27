import { describe, expect, it } from "vitest";

import { readSearch } from "./history";
import { chatLink, isChatPath, parseAbout, returnPath } from "./links";

describe("Chat's addresses", () => {
  it("names each destination once, and keeps the ones people have saved", () => {
    expect(chatLink({ kind: "new" })).toBe("/app/chat");
    expect(chatLink({ kind: "new", to: "selestial" })).toBe("/app/chat");
    expect(chatLink({ kind: "general", id: "abc123" })).toBe("/app/chat/abc123");
    expect(chatLink({ kind: "agent", id: "abc123", from: "/app/chat/xyz" })).toBe("/app/chat/agent/abc123?from=%2Fapp%2Fchat%2Fxyz");
    expect(chatLink({ kind: "updates", agent: "quality" })).toBe("/app/chat/updates/quality");
    expect(chatLink({ kind: "history", to: "dispatch" })).toBe("/app/chat?view=history&with=dispatch");
    const link = new URL(chatLink({ kind: "new", to: "dispatch", about: [{ table: "jobs", id: "k57abcdefgh" }], from: "/app/calendar?view=week" }), "https://x");
    expect([link.searchParams.get("to"), link.searchParams.getAll("about"), link.searchParams.get("from")]).toEqual(["dispatch", ["jobs:k57abcdefgh"], "/app/calendar?view=week"]);
  });

  it("goes back only to a page of the app", () => {
    for (const good of ["/app", "/app/calendar?view=week", "/app/chat/abc"]) expect(returnPath(good)).toBe(good);
    for (const bad of [null, "", "https://evil.example", "//evil.example", "/application", "/app/../login", "/app\\evil", "/app/a b", `/app/${"x".repeat(400)}`, "javascript:alert(1)"]) expect(returnPath(bad), String(bad)).toBeNull();
  });

  it("reads only records it knows, a few of them, once each", () => {
    expect(parseAbout(["jobs:k57abcdefgh", "jobs:k57abcdefgh", "members:k57abcdefgh", "jobs:", "jobs:a b", "jobs:k57abcdefgh:x"])).toEqual([{ table: "jobs", id: "k57abcdefgh" }]);
    expect(parseAbout(Array.from({ length: 9 }, (_, i) => `jobs:k57abcdefg${i}`))).toHaveLength(5);
  });

  it("knows its own pages, old ones included", () => {
    for (const path of ["/app/chat", "/app/chat/abc", "/app/chat/agent/abc", "/app/chats", "/app/agents/chat"]) expect(isChatPath(path)).toBe(true);
    for (const path of ["/app/chatter", "/app/agents/dispatch", "/app"]) expect(isChatPath(path)).toBe(false);
  });
});

describe("what a search asks for", () => {
  const names = [{ id: "selestial", name: "Selestial AI" }, { id: "dispatch", name: "Dispatch" }, { id: "customer-care", name: "Care" }];
  it("reads an agent's name as who, and the rest as words", () => {
    expect(readSearch("disp", names)).toEqual({ who: ["dispatch"], words: "" });
    expect(readSearch("Dispatch friday", names)).toEqual({ who: ["dispatch"], words: "friday" });
    expect(readSearch("friday dispatch", names)).toEqual({ who: ["dispatch"], words: "friday" });
    expect(readSearch("careful move-out", names)).toEqual({ who: [], words: "careful move-out" });
    expect(readSearch(" d ", names)).toEqual({ who: [], words: "d" });
  });
});
