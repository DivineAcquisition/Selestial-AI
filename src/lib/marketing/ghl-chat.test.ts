import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { GHL_CHAT_RESOURCES_URL, GHL_CHAT_SRC, GHL_CHAT_WIDGET_ID, ghlChatOnPage, ghlChatWidgetEnabled } from "./ghl-chat";

const read = (file: string) => readFileSync(path.resolve(__dirname, file), "utf8");

describe("the GoHighLevel chat widget", () => {
  it("keeps the snippet Malik gave, character for character", () => {
    expect(GHL_CHAT_SRC).toBe("https://widgets.leadconnectorhq.com/loader.js");
    expect(GHL_CHAT_RESOURCES_URL).toBe("https://widgets.leadconnectorhq.com/chat-widget/loader.js");
    expect(GHL_CHAT_WIDGET_ID).toBe("6b3569784dc41ad87274deeb");
    const widget = read("../../components/marketing/ghl-chat-widget.tsx");
    expect(widget).toContain("data-resources-url={GHL_CHAT_RESOURCES_URL}");
    expect(widget).toContain("data-widget-id={GHL_CHAT_WIDGET_ID}");
    expect(widget).toContain('strategy="lazyOnload"');
    expect(widget).toContain("src={GHL_CHAT_SRC}");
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

  it("knows the home page by the name Vercel refreshes it under, so its HTML never hides the chat", () => {
    expect(ghlChatOnPage("/index")).toBe(true);
  });

  it("stays off the workspace, sign-in, the partner portal, docs, updates, and a customer's pages", () => {
    for (const path of ["/app", "/app/inbox", "/work", "/staff", "/sales", "/login", "/signup", "/partners/dashboard", "/dashboard", "/using-selestial", "/updates", "/b/acme/book", "/c/portal/token", "/apply/acme", "/docs-export"]) {
      expect(ghlChatOnPage(path), path).toBe(false);
    }
  });

  it("is hidden where it doesn't belong, for somebody who came from a page that has it", () => {
    expect(read("../../components/marketing/ghl-chat-widget.tsx")).toMatch(/if \(!ghlChatOnPage\(pathname\)\) return <style>\{"chat-widget\{display:none!important\}"\}<\/style>/);
  });

  it("turns off with NEXT_PUBLIC_GHL_CHAT_WIDGET=off, and never loads on the demo or the sandbox", () => {
    expect(ghlChatWidgetEnabled({})).toBe(true);
    expect(ghlChatWidgetEnabled({ NEXT_PUBLIC_GHL_CHAT_WIDGET: "off" })).toBe(false);
    expect(ghlChatWidgetEnabled({ NEXT_PUBLIC_GHL_CHAT_WIDGET: "OFF" })).toBe(false);
    expect(ghlChatWidgetEnabled({ NEXT_PUBLIC_SANDBOX: "on" })).toBe(false);
    expect(ghlChatWidgetEnabled({ NEXT_PUBLIC_PRESENTER_DEMO: "on" })).toBe(false);
  });
});
