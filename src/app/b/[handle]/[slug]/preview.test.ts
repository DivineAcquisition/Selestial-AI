import { describe, expect, it, vi } from "vitest";

import { robotsAllows, robotsFor } from "@/lib/seo/crawlers";

import { metadata as privateMetadata } from "../../layout";
import { generateMetadata } from "./layout";

const { preview } = vi.hoisted(() => ({ preview: vi.fn() }));
vi.mock("@/components/booking/live", () => ({ BookingProviders: () => null }));
vi.mock("./public-preview", () => ({ publishedPreview: preview, linkOrigin: () => "https://link.example.test" }));
const route = { params: Promise.resolve({ handle: "alpha", slug: "home" }) };
const page = { handle: "alpha", slug: "home", name: "Alpha Cleaning", heading: "Where do you need service?", action: "Book online", description: "Enter your ZIP", color: "#005500", hero: null, logo: null, version: "abc123" };
const image = (meta: Awaited<ReturnType<typeof generateMetadata>>) => (meta.openGraph?.images as { url: string }[])[0]?.url;

describe("a shared booking link", () => {
  it("uses the company's own name, words, photo and address", async () => {
    preview.mockResolvedValue({ ...page, hero: "https://files.example.test/photo.jpg" });
    const meta = await generateMetadata(route);
    expect(meta).toMatchObject({ title: { absolute: "Alpha Cleaning · Book online" }, description: "Enter your ZIP", applicationName: "Alpha Cleaning", openGraph: { siteName: "Alpha Cleaning", url: "https://link.example.test/b/alpha/home" } });
    expect(image(meta)).toBe("https://files.example.test/photo.jpg");
    expect(meta.twitter?.images).toEqual(meta.openGraph?.images);
  });
  it("draws a card on the link host without a photo, at a new address after a rebrand", async () => {
    preview.mockResolvedValue(page);
    const meta = await generateMetadata(route);
    expect((meta.openGraph?.images as object[])[0]).toMatchObject({ url: "https://link.example.test/b/alpha/home/share?v=abc123", width: 1200, height: 630 });
    preview.mockResolvedValue({ ...page, version: "def456" });
    expect(image(await generateMetadata(route))).not.toBe(image(meta));
  });
  it("shows neither Selestial's art nor the company for a form that isn't published, or a private link", async () => {
    preview.mockResolvedValue(null);
    for (const meta of [await generateMetadata(route), privateMetadata]) {
      expect(meta.openGraph?.images).toEqual([]);
      expect(meta.twitter?.images).toEqual([]);
      expect(JSON.stringify(meta)).not.toMatch(/Selestial|Alpha/);
    }
  });
  it("can be read by the programs that draw previews, and only there", () => {
    const env = { VERCEL_ENV: "production", NEXT_PUBLIC_SITE_ORIGIN: "https://selestial.io", LINK_ORIGIN: "https://link.selestial.io" };
    const robots = robotsFor({ host: "link.selestial.io", env });
    for (const agent of ["Twitterbot", "facebookexternalhit", "LinkedInBot", "Slackbot-LinkExpanding"]) {
      expect(robotsAllows(robots, agent, "/b/alpha/home"), agent).toBe(true);
      expect(robotsAllows(robots, agent, "/b/alpha/home/share"), agent).toBe(true);
      expect(robotsAllows(robots, agent, "/b/resume"), agent).toBe(false);
      expect(robotsAllows(robots, agent, "/b/unsubscribe"), agent).toBe(false);
      expect(robotsAllows(robots, agent, "/c/pay/token"), agent).toBe(false);
    }
    for (const agent of ["Googlebot", "GPTBot", "AnyOtherBot"]) expect(robotsAllows(robots, agent, "/b/alpha/home"), agent).toBe(false);
    expect(robotsAllows(robotsFor({ host: "link.selestial.io", env: { ...env, VERCEL_ENV: "preview" } }), "Twitterbot", "/b/alpha/home")).toBe(false);
  });
});
