import { describe, expect, it } from "vitest";

import { MAX_WORDS, movedAddress, movedChat, movedHistory } from "./moved";

describe("addresses Chat had before", () => {
  it("sends the list of conversations to Chat's own list, with the way back", () => {
    expect(movedHistory({})).toBe("/app/chat?view=history");
    expect(movedHistory({ return: "/app/clients" })).toBe("/app/chat?view=history&from=%2Fapp%2Fclients");
  });

  it("keeps the agent, the conversation and the way back", () => {
    expect(movedChat({})).toBe("/app/chat");
    expect(movedChat({ agent: "recruiter" })).toBe("/app/chat?to=recruiter");
    expect(movedChat({ agent: "sales", thread: "abc12345", return: "/app/agents/sales" })).toBe("/app/chat/agent/abc12345?from=%2Fapp%2Fagents%2Fsales");
  });

  it("leaves words for the message box, and no more than it takes", () => {
    expect(movedChat({ draft: " Hire two & train " })).toBe("/app/chat?draft=Hire%20two%20%26%20train");
    expect(movedChat({ agent: "recruiter", draft: "Hire" })).toBe("/app/chat?to=recruiter&draft=Hire");
    expect(new URL(movedChat({ draft: "a".repeat(5000) }), "https://x.test").searchParams.get("draft")).toHaveLength(MAX_WORDS);
  });

  it("knows both by their address, and leaves every other one alone", () => {
    const at = (address: string) => { const url = new URL(address, "https://x.test"); return movedAddress(url.pathname, url.searchParams); };
    expect(at("/app/chats?return=%2Fapp%2Fclients")).toBe("/app/chat?view=history&from=%2Fapp%2Fclients");
    expect(at("/app/agents/chat/?agent=recruiter")).toBe("/app/chat?to=recruiter");
    expect(at("/app/agents/chat?agent=sales&agent=recruiter")).toBe("/app/chat");
    for (const other of ["/app/chat?to=recruiter", "/app/chats/old", "/app/agents", "/app/agents/recruiter", "/chats"]) expect(at(other)).toBeNull();
  });

  it("never goes anywhere but Chat, whatever the address says", () => {
    for (const bad of ["https://evil.example", "//evil.example", "/app/../staff", "/staff"]) {
      expect(movedChat({ return: bad })).toBe("/app/chat");
      expect(movedHistory({ return: bad })).toBe("/app/chat?view=history");
    }
    expect(movedChat({ agent: "nobody" })).toBe("/app/chat");
    expect(movedChat({ agent: ["sales", "recruiter"] })).toBe("/app/chat");
    expect(movedChat({ thread: "../../staff" })).toBe("/app/chat/agent/..%2F..%2Fstaff");
  });
});
