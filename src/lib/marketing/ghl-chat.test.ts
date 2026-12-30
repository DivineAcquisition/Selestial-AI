import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { makeChoice } from "@/lib/consent/model";

import { GHL_CHAT_RESOURCES_URL, GHL_CHAT_SRC, GHL_CHAT_WIDGET_ID, ghlChatMayLoad, ghlChatOnPage, ghlChatWidgetEnabled } from "./ghl-chat";

const read = (file: string) => readFileSync(path.resolve(__dirname, file), "utf8");

describe("the GoHighLevel chat widget", () => {
  it("keeps the snippet Malik gave, character for character", () => {
    expect(GHL_CHAT_SRC).toBe("https://widgets.leadconnectorhq.com/loader.js");
    expect(GHL_CHAT_RESOURCES_URL).toBe("https://widgets.leadconnectorhq.com/chat-widget/loader.js");
    expect(GHL_CHAT_WIDGET_ID).toBe("6b354fe2455e0a90c9e8d7cd");
    const widget = read("../../components/marketing/ghl-chat-widget.tsx");
    expect(widget).toContain('setAttribute("data-resources-url", GHL_CHAT_RESOURCES_URL)');
    expect(widget).toContain('setAttribute("data-widget-id", GHL_CHAT_WIDGET_ID)');
    expect(widget).toContain("script.src = GHL_CHAT_SRC");
    // Only the component's own check adds it: a <Script> tag would load before any choice.
    expect(widget).not.toContain("next/script");
  });

  it("is mounted once, in the root layout, so taking it off is one removal", () => {
    const layout = read("../../app/layout.tsx");
    expect(layout.match(/<GhlChatWidget \/>/g)).toHaveLength(1);
    expect(read("../../components/trust/public-page.tsx")).not.toContain("GhlChatWidget");
  });

  it("shows on the public marketing pages, including the access and partners hosts' own addresses", () => {
    for (const path of ["/", "/pricing", "/book-a-call", "/agents/sales", "/compare/jobber", "/resources/cleaning-checklists", "/waitlist/expand", "/demo", "/demo/confirmed", "/founding", "/recruiter", "/ai-team", "/ai-team/book", "/privacy", "/cookies", "/partners", "/partners/help", "/help", "/terms"]) {
      expect(ghlChatOnPage(path), path).toBe(true);
    }
  });

  it("stays off the workspace, sign-in, the partner portal, docs, updates, and a customer's pages", () => {
    for (const path of ["/app", "/app/inbox", "/work", "/staff", "/sales", "/login", "/signup", "/partners/dashboard", "/dashboard", "/using-selestial", "/updates", "/b/acme/book", "/c/portal/token", "/apply/acme", "/docs-export"]) {
      expect(ghlChatOnPage(path), path).toBe(false);
    }
  });

  it("loads only after the visitor allows Advertising, and only where optional tools may run", () => {
    const now = Date.UTC(2026, 11, 30, 20);
    const at = { pathname: "/pricing", search: "", choice: makeChoice(true, true, false, now), gpc: false, now };
    expect(ghlChatMayLoad(at)).toBe(true);
    expect(ghlChatMayLoad({ ...at, search: "?utm_source=meta" })).toBe(true);
    // No choice yet, declined, analytics only, a Global Privacy Control signal, and a choice made before the chat was listed.
    expect(ghlChatMayLoad({ ...at, choice: null })).toBe(false);
    expect(ghlChatMayLoad({ ...at, choice: makeChoice(false, false, false, now) })).toBe(false);
    expect(ghlChatMayLoad({ ...at, choice: makeChoice(true, false, false, now) })).toBe(false);
    expect(ghlChatMayLoad({ ...at, gpc: true })).toBe(false);
    expect(ghlChatMayLoad({ ...at, choice: { ...at.choice, c: undefined } })).toBe(false);
    for (const pathname of ["/privacy/requests", "/security/report", "/security/review", "/demo", "/app", "/login"]) expect(ghlChatMayLoad({ ...at, pathname }), pathname).toBe(false);
    for (const search of ["?token=abc", "?contact_id=abc", "?email=pat%40example.com"]) expect(ghlChatMayLoad({ ...at, search }), search).toBe(false);
  });

  it("turns off with NEXT_PUBLIC_GHL_CHAT_WIDGET=off, and never loads on the demo or the sandbox", () => {
    expect(ghlChatWidgetEnabled({})).toBe(true);
    expect(ghlChatWidgetEnabled({ NEXT_PUBLIC_GHL_CHAT_WIDGET: "off" })).toBe(false);
    expect(ghlChatWidgetEnabled({ NEXT_PUBLIC_GHL_CHAT_WIDGET: "OFF" })).toBe(false);
    expect(ghlChatWidgetEnabled({ NEXT_PUBLIC_SANDBOX: "on" })).toBe(false);
    expect(ghlChatWidgetEnabled({ NEXT_PUBLIC_PRESENTER_DEMO: "on" })).toBe(false);
  });
});
