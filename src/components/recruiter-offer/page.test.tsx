/**
 * /recruiter: the hero's order and wording, the agentic desk still in it, the price matching the billing catalog,
 * and the primary action going to the Recruiter-only checkout entry (through sign-up), never a required call.
 */
import { existsSync, writeFileSync } from "node:fs";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PLANS, RECRUITER_INTRO } from "../../../convex/lib/billing/catalog";
import { RECRUITER_FILM, RECRUITER_WALKTHROUGH } from "@/lib/demo/video";
import { DESK, HERO, RECRUITER_CTA, RECRUITER_FREE_CTA, RECRUITER_INTRO_PRICE, RECRUITER_PRICE, WALKTHROUGH } from "@/lib/recruiter-offer/content";

import { RecruiterOfferPage } from "./page";

const html = renderToStaticMarkup(<RecruiterOfferPage />);
// With VISUAL_OUT set, the page is also written there as HTML, to be looked at with the built styles.
if (process.env.VISUAL_OUT) writeFileSync(`${process.env.VISUAL_OUT}/recruiter.html`, html);
const start = html.indexOf('id="recruiter-hero"');
const hero = html.slice(start, html.indexOf('id="problem"'));
const dollars = (cents: number) => `$${cents / 100}`;

describe("recruiter hero", () => {
  it("runs qualifier, headline, subhead, CTA, supporting line, capability strip, then the agentic desk", () => {
    const marks = ['data-hero="qualifier"', "<h1", 'data-hero="vsl"', 'data-hero="subhead"', 'data-cta-position="hero"', 'data-hero="supporting"', 'data-hero="capabilities"', 'data-hero="desk"'];
    const at = marks.map((mark) => hero.indexOf(mark));
    expect(at.every((index) => index >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("keeps Recruiter's desk and the other agentic visuals", () => {
    expect(hero).toContain(DESK.label);
    expect(html).toContain("Since you last checked");
    expect(html).toContain('role="tablist"');
  });

  it("states the configured standard price, with the introductory month only as a note", () => {
    expect(RECRUITER_PRICE).toBe(dollars(PLANS.recruiter.monthlyCents));
    expect(RECRUITER_INTRO_PRICE).toBe(dollars(RECRUITER_INTRO.firstMonthCents));
    expect(hero).toContain(`For ${RECRUITER_PRICE}/month, your AI Recruiter`);
    expect(hero).toContain("Messaging and additional usage are billed separately.");
    expect(hero).not.toContain(RECRUITER_INTRO_PRICE);
    expect(html).toContain(`Eligible new subscribers pay ${RECRUITER_INTRO_PRICE} for the first month`);
  });

  it("lists only the verified capabilities", () => {
    for (const item of ["Shareable application link", "Applicant tracking", "Automated follow-ups", "Human-approved offers"]) expect(hero).toContain(item);
    expect(HERO.capabilities).toHaveLength(4);
  });

  it("sends the primary action to the Recruiter checkout entry", () => {
    expect(RECRUITER_CTA.mode).toBe("checkout");
    const cta = hero.match(/<a href="([^"]+)"[^>]*data-cta-position="hero"[^>]*>([^<]*)/);
    expect(cta?.[1]).toBe(RECRUITER_CTA.path.replace(/&/g, "&amp;"));
    expect(cta?.[1]).toContain(encodeURIComponent("/app/recruiter-start"));
    expect(cta?.[2]).toBe("Get My AI Recruiter");
  });
});

describe("the two videos", () => {
  it("puts the film, with its own thumbnail, in the hero and the longer video further down, after the steps", () => {
    expect(RECRUITER_FILM).toMatchObject({ kind: "wistia", mediaId: "4jpybq7bn6" });
    expect(RECRUITER_WALKTHROUGH).toMatchObject({ kind: "wistia", mediaId: "2er6m6dxoj" });
    const poster = RECRUITER_FILM.kind === "wistia" ? RECRUITER_FILM.poster : undefined;
    expect(hero).toContain('media-id="4jpybq7bn6"');
    expect(hero).toContain(`poster="${poster}"`);
    expect(existsSync(`public${poster}`)).toBe(true);
    const at = ['id="how-it-works"', `id="${WALKTHROUGH.id}"`, 'id="included"'].map((mark) => html.indexOf(mark));
    expect(at.every((index) => index > start)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("loads the longer video only near the screen, and sends its viewers to the page for the price", () => {
    expect(html).not.toContain("2er6m6dxoj");
    expect(html).toContain(WALKTHROUGH.note);
  });
});

it("never offers a call", () => {
  expect(html).not.toMatch(/book a call|book-a-call|ai-team\/book/i);
});

describe("recruiter offer while Recruiter Free is on", () => {
  const previous = process.env.RECRUITER_FREE;
  process.env.RECRUITER_FREE = "on";
  const freeHtml = renderToStaticMarkup(<RecruiterOfferPage />);
  const countedHtml = renderToStaticMarkup(<RecruiterOfferPage places={{ places: 15, used: 6 }} />);
  const fullHtml = renderToStaticMarkup(<RecruiterOfferPage places={{ places: 15, used: 15 }} />);
  if (previous === undefined) delete process.env.RECRUITER_FREE;
  else process.env.RECRUITER_FREE = previous;

  it("shows the real count of free places, and none when it can't be read", () => {
    expect(countedHtml).toContain("9 of 15 free spots left");
    expect(freeHtml).not.toContain("free spots left");
    expect(freeHtml + countedHtml).not.toMatch(/book a call/i);
  });

  it("becomes the paid offer once every place is taken", () => {
    expect(fullHtml).not.toContain(RECRUITER_FREE_CTA);
    expect(fullHtml).not.toContain("offer%3Dfree");
    expect(fullHtml).toContain("Get My AI Recruiter");
    expect(fullHtml).toContain("$69");
  });

  it("leads with free access, and states the paid price only in the cost answer", () => {
    const hero = freeHtml.slice(freeHtml.indexOf('id="recruiter-hero"'), freeHtml.indexOf('id="problem"'));
    expect(hero).toContain("Start free.");
    expect(hero).not.toContain("$69");
    expect(hero).not.toContain("/month");
    expect(freeHtml).toContain(">Free<");
    // The Owner's answer of December 30, 2026: the paid price is stated here too, after the offer and never as its headline.
    expect(freeHtml.slice(0, freeHtml.indexOf("What does Recruiter cost"))).not.toContain(RECRUITER_PRICE);
    expect(freeHtml).toContain(`When you need more credits, paid Recruiter is ${RECRUITER_PRICE} a month.`);
    expect(freeHtml).not.toContain("$39");
    expect(freeHtml).toContain("150 Selestial Credits a month.");
    // A free start needs a card that takes a $1 hold (convex/billingCardCheck.ts): never promised otherwise.
    expect(freeHtml).toContain("No charge today. Card required to verify");
    expect(freeHtml).not.toMatch(/no (credit )?card/i);
  });

  it("uses the free wording on every action button", () => {
    const labels = [...freeHtml.matchAll(/data-cta-position="([^"]+)"[^>]*>([^<]*)/g)].map((match) => [match[1], match[2]?.trim()]);
    expect(labels.length).toBeGreaterThan(0);
    for (const [, label] of labels) expect(label).toBe(RECRUITER_FREE_CTA);
  });
});
