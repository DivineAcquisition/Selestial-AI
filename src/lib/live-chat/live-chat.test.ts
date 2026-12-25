/** When live chat is on, and what the workspace accepts from the page Crisp runs in (docs/support/01-live-chat.md). */
import { describe, expect, it } from "vitest";

import { decide } from "@/lib/hosts";

import { CHANNEL, CHAT_FRAME_PATH, crispWebsiteId, fromFrame } from "./config";
import { FRAME_HTML } from "./frame";

const ID = "7598bf86-9ebb-46bc-8c61-be8929bbf93d";

describe("live chat", () => {
  it("is off without a proper id, and always on the demo and the sandbox", () => {
    expect(crispWebsiteId(undefined, null)).toBeNull();
    expect(crispWebsiteId("  ", null)).toBeNull();
    expect(crispWebsiteId('"><script>', null)).toBeNull();
    expect(crispWebsiteId(ID, "demo")).toBeNull();
    expect(crispWebsiteId(ID, "sandbox")).toBeNull();
    expect(crispWebsiteId(` ${ID} `, null)).toBe(ID);
  });

  it("takes only its own messages, with a sensible count", () => {
    expect(fromFrame({ type: "closed" })).toBeNull();
    expect(fromFrame("closed")).toBeNull();
    expect(fromFrame({ channel: CHANNEL, type: "start" })).toBeNull();
    expect(fromFrame({ channel: CHANNEL, type: "closed", extra: 1 })).toEqual({ type: "closed" });
    expect(fromFrame({ channel: CHANNEL, type: "unread", count: 3 })).toEqual({ type: "unread", count: 3 });
    for (const count of [-1, 1.5, "x", null]) expect(fromFrame({ channel: CHANNEL, type: "unread", count })).toEqual({ type: "unread", count: 0 });
  });

  it("serves its page on the workspace's host only, holding nothing about anyone", () => {
    const map = { public: "https://www.example.test", app: "https://app.example.test" };
    expect(decide({ host: "app.example.test", pathname: CHAT_FRAME_PATH }, map)).toEqual({ kind: "next", noindex: true });
    expect(decide({ host: "www.example.test", pathname: CHAT_FRAME_PATH }, map)).toEqual({ kind: "redirect", to: "https://app.example.test/chat-frame" });
    expect(FRAME_HTML).not.toContain(ID);
    expect(FRAME_HTML).toContain("event.origin !== location.origin");
  });
});
