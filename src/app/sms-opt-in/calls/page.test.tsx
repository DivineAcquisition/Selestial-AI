/**
 * The page a carrier's reviewer reads must say exactly what the confirmation page asks, and ask nothing itself.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/trust/public", () => ({ loadPublicTrust: async () => ({}) }));
vi.mock("@/components/trust/public-page", () => ({ PublicPage: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

import { SMS_WORDING } from "../../../../convex/lib/demo/sequence/copy";

const { default: CallTextsPage } = await import("./page");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("texts about a booked call, for anyone to read", () => {
  it("shows the confirmation page's own words, unticked, and collects nothing", async () => {
    const html = renderToStaticMarkup(await CallTextsPage());
    expect(text(html)).toContain(SMS_WORDING);
    expect(html).toMatch(/<input type="checkbox" disabled=""/);
    expect(html).not.toMatch(/checked=|<form|type="tel"/);
  });

  it("carries what carriers look for: who, how often, rates, STOP, HELP, and that numbers aren't shared", async () => {
    const words = text(renderToStaticMarkup(await CallTextsPage()));
    for (const needed of ["Selestial Call Reminders", "Message frequency varies", "Message and data rates may apply", "Reply STOP", "Reply HELP", "never sold or shared", "Privacy Policy", "Terms of Service"]) expect(words, needed).toContain(needed);
    expect(words).toContain("Your call with Malik starts at 2:00 PM");
    expect(words).toContain("https://meet.google.com/abc-defg-hij");
  });
});
