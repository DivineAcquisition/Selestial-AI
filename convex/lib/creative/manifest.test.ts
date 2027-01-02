/** Laying out an ad and checking it adds up, before anything is drawn. Pure. */
import { describe, expect, it } from "vitest";

import type { Id } from "../../_generated/dataModel";
import { brandOf, buildManifest, captionsFrom, manifestProblems, renderPlan, shotAsset } from "./manifest";
import { inkOn, pictureNodes, textWidth, vttOf, wordNodes, wrap, type Node } from "./scene";
import { missingFacts, planSet } from "./plan";
import { DIMENSIONS, fakeProof, FORMATS, privateDetail, RATIOS, type Brief, type ItemContent, type Shot } from "./spec";

const id = (name: string) => name as Id<"mediaAssets">;
const brief: Brief = { goal: "recurring_home", custom: "", services: ["Recurring home cleaning"], areas: ["Austin"], audience: "", offer: "", cta: "Get your price", destination: "" };
const asset = (key: string, over: Partial<Shot> = {}): Shot => ({ key, source: { kind: "asset", assetId: id(`asset${key}`) }, text: "Words", seconds: 4, ...over });
const content = (shots: Shot[], over: Partial<ItemContent> = {}): ItemContent => ({ title: "T", headline: "Come home to a clean kitchen every single week of the year", support: "Regular cleaning for your home", offer: "$40 off your first visit", area: "Serving Austin, Round Rock, Pflugerville", cta: "Get your price", narration: "", ratios: ["1:1"], shots, tier: "standard", ...over });
const make = (format: (typeof FORMATS)[number], c: ItemContent, ratio: (typeof RATIOS)[number] = "1:1", audio: { assetId: string; durationMs: number } | null = null) => buildManifest({ format, content: c, ratio, brand: brandOf({ name: "Bright Oak", logoAssetId: "logo" }), kinds: new Map([["assetv", "video"]]), audio, captions: [] });
const boxes = (nodes: Node[]) => nodes.filter((node): node is Extract<Node, { t: "text" }> => node.t === "text");

describe("layout", () => {
  it.each(RATIOS)("keeps every word inside the picture at %s, with the longest words allowed", (ratio) => {
    for (const [format, shots] of [["static", [asset("a")]], ["before_after", [asset("a"), asset("b")]], ["carousel", [asset("a", { text: "W".repeat(70) }), asset("b", { source: { kind: "card" } })]]] as const) {
      const m = make(format, content([...shots], { headline: "Supercalifragilistic ".repeat(3).trim(), offer: "W".repeat(60) }), ratio);
      for (const scene of m.scenes) for (const node of boxes(wordNodes(m, scene))) {
        const width = textWidth(node.value, node.size);
        const left = node.anchor === "middle" ? node.x - width / 2 : node.x;
        expect(left, node.value).toBeGreaterThanOrEqual(0);
        expect(left + width, node.value).toBeLessThanOrEqual(m.width);
        expect(node.y).toBeGreaterThan(0);
        expect(node.y).toBeLessThan(m.height);
      }
    }
  });

  it.each(RATIOS)("never lays words over a before or an after at %s", (ratio) => {
    const m = make("before_after", content([asset("a"), asset("b")]), ratio);
    const photos = pictureNodes(m, m.scenes[0]).filter((node) => node.t === "image");
    const foot = Math.max(...photos.map((node) => node.y + node.h));
    const words = boxes(wordNodes(m, m.scenes[0]));
    expect(words.filter((node) => node.y < foot).map((node) => node.value)).toEqual(["Before", "After"]);
    expect(words.length).toBeGreaterThan(3);
    // Both photos get the same room.
    expect([photos[0].w, photos[0].h]).toEqual([photos[1].w, photos[1].h]);
  });

  it("breaks lines the same way everywhere and says when words were cut", () => {
    expect(wrap("one two three four", 100, 400, 1)[0]).toMatch(/…$/);
    expect(wrap("", 100, 400, 2)).toEqual([]);
    expect([inkOn("#7a3cff"), inkOn("#ffe08a")]).toEqual(["#ffffff", "#170a46"]);
  });

  it("escapes what a person typed", () => {
    const m = make("static", content([asset("a")], { headline: `<script>"x"&` }));
    const [frame] = renderPlan(m, "r0").frames;
    expect(frame.words).not.toContain("<script>");
    expect(frame.words).toContain("&lt;script&gt;");
  });
});

describe("a manifest that adds up", () => {
  const shots = [asset("v", { source: { kind: "asset", assetId: id("assetv") }, seconds: 6 }), asset("b"), asset("end", { source: { kind: "card" }, seconds: 3 })];
  it("overlaps shots by one transition and holds the last until the voice ends", () => {
    const m = make("narrated", content(shots), "9:16", { assetId: "voice", durationMs: 15_000 });
    expect(m.scenes.map((scene) => [scene.kind, scene.startMs])).toEqual([["clip", 0], ["still", 5_600], ["card", 9_200]]);
    expect(m.durationMs).toBe(15_500);
    expect(manifestProblems(m)).toEqual([]);
  });
  it("is refused with a gap, a missing picture, a long voice, a wrong size or captions out of order", () => {
    const m = make("narrated", content(shots), "9:16", { assetId: "voice", durationMs: 5_000 });
    expect(manifestProblems({ ...m, durationMs: m.durationMs + 10 })[0]).toMatch(/length/);
    expect(manifestProblems({ ...m, width: 10 })[0]).toMatch(/size/);
    expect(manifestProblems({ ...m, audio: { assetId: "voice", durationMs: 99_000 } })).toContain("The voice is longer than the video.");
    expect(manifestProblems({ ...m, captions: [{ startMs: 500, endMs: 400, text: "x" }] })[0]).toMatch(/captions/);
    expect(manifestProblems(make("static", content([asset("a", { source: { kind: "image", prompt: "A room" } })])))[0]).toMatch(/no picture/);
    expect(manifestProblems(m, 10)[0]).toMatch(/at most 10/);
  });
  it("forgets what was made for words that changed", () => {
    const made = asset("a", { source: { kind: "image", prompt: "A room" }, made: { assetId: id("made"), prompt: "A room" } });
    expect(shotAsset(made)).toBe("made");
    expect(shotAsset({ ...made, source: { kind: "image", prompt: "Another room" } })).toBeNull();
  });
});

describe("captions", () => {
  it("follow the voice, never overlap and become a WebVTT file", () => {
    const text = "Come home to clean. We take the cleaning so you do not have to.";
    const characters = [...text];
    const captions = captionsFrom({ characters, starts: characters.map((_, i) => i * 0.05), ends: characters.map((_, i) => (i + 1) * 0.05) });
    expect(captions[0].text).toBe("Come home to clean.");
    expect(captions.map((row) => row.text).join(" ")).toBe(text);
    for (const [index, row] of captions.entries()) expect(row.startMs).toBeGreaterThanOrEqual(captions[index - 1]?.endMs ?? 0);
    expect(vttOf(captions)).toMatch(/^WEBVTT\n\n1\n00:00:00\.000 --> 00:00:00\.950\nCome home to clean\./);
  });
});

describe("the plan", () => {
  it("is the same for the same facts, and every ad can be laid out", () => {
    const facts = { company: "Bright Oak", photos: [] };
    expect(planSet(brief, facts)).toEqual(planSet(brief, facts));
    for (const row of planSet(brief, facts)) for (const ratio of row.content.ratios) expect(make(row.format, row.content, ratio)).toMatchObject(DIMENSIONS[ratio].height === 1080 ? { height: 1080 } : {});
  });
  it("asks for what it doesn't know and makes up no offer, place or claim", () => {
    expect(missingFacts({ ...brief, areas: [], cta: "" }).map((row) => row.key)).toEqual(["areas", "cta"]);
    for (const goal of ["recurring_home", "first_deep_clean", "move_out", "commercial_walkthrough", "custom"] as const) {
      const words = JSON.stringify(planSet({ ...brief, goal, areas: [], services: [] }, { company: "Bright Oak", photos: [] }).map((row) => [row.content.headline, row.content.support, row.content.offer, row.content.narration, row.content.shots.map((shot) => shot.text)]));
      expect(words).not.toMatch(/\$|%|off your|insured|guarantee|\bstars?\b|rated|years|same day|24\/7|available|Austin|Serving/i);
    }
  });
  it("leaves before-and-after waiting for real photos", () => {
    const rows = planSet(brief, { company: "Bright Oak", photos: [] }).filter((row) => row.format === "before_after");
    expect(rows.every((row) => row.content.shots.every((shot) => shot.source.kind === "upload"))).toBe(true);
  });
  it("spots private details and pretend proof", () => {
    expect(privateDetail("A kitchen with 3 windows and 12 chairs, no people")).toBeNull();
    expect(privateDetail("4 Elm St.")).toMatch(/street address/);
    expect(fakeProof("a before and after of a sink")).not.toBeNull();
    for (const row of planSet(brief, { company: "Bright Oak", photos: [] })) for (const shot of row.content.shots) if ("prompt" in shot.source) expect([privateDetail(shot.source.prompt), fakeProof(shot.source.prompt)]).toEqual([null, null]);
  });
});
