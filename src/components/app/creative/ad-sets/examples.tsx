"use client";

/**
 * The styles, shown as ads (docs/marketing/11-ad-creative-sets.md). Every example is drawn by the code that draws the real ones,
 * from a made-up company and Selestial's own room drawings. They exist only here, each says "Example", and nothing in
 * them can reach a customer's draft: a new set starts from the company's own records.
 */
import { useEffect, useMemo, useState } from "react";

import type { Ad, Picture } from "@/lib/app/creative/draw";
import { cn } from "@/lib/utils";

import { treatmentOf, type Size, type Style, type Treatment } from "../../../../../convex/lib/marketing/creative/catalog";
import type { Content, Scene } from "../../../../../convex/lib/marketing/creative/content";
import { CarouselPreview, MotionPreview, StillPreview } from "./preview";
import { useFont } from "./shared";

const ROOMS = ["kitchen", "living", "bath", "move", "office"] as const;
type Art = (typeof ROOMS)[number] | "before" | "person" | "team" | "wipe";
const S = 800;
const sheet = (paint: (c: CanvasRenderingContext2D) => void): Picture => {
  const canvas = document.createElement("canvas");
  Object.assign(canvas, { width: S, height: S });
  paint(canvas.getContext("2d")!);
  return { image: canvas, width: S, height: S };
};
/** A plain figure in the brand's shapes: a drawing of a person, and of nobody. */
const figure = (wall: string, shirt: string, cap: boolean) =>
  sheet((c) => {
    c.fillStyle = wall;
    c.fillRect(0, 0, S, S);
    c.fillStyle = "rgba(255,255,255,.35)";
    c.beginPath();
    c.arc(640, 170, 150, 0, 7);
    c.fill();
    c.fillStyle = shirt;
    c.beginPath();
    c.roundRect(190, 560, 420, 400, 170);
    c.fill();
    c.fillStyle = "#e8b89a";
    c.fillRect(355, 480, 90, 120);
    c.beginPath();
    c.ellipse(400, 390, 118, 146, 0, 0, 7);
    c.fill();
    c.fillStyle = "#2f1f57";
    c.beginPath();
    c.ellipse(400, 300, 134, 92, 0, Math.PI, 0);
    c.fill();
    if (cap) {
      c.fillStyle = shirt;
      c.beginPath();
      c.ellipse(400, 296, 138, 96, 0, Math.PI, 0);
      c.fill();
      c.fillRect(262, 286, 330, 22);
    }
    c.fillStyle = "#2f1f57";
    for (const x of [356, 444]) {
      c.beginPath();
      c.arc(x, 392, 9, 0, 7);
      c.fill();
    }
    c.strokeStyle = "#2f1f57";
    c.lineWidth = 8;
    c.lineCap = "round";
    c.beginPath();
    c.arc(400, 436, 36, 0.35, Math.PI - 0.35);
    c.stroke();
  });

let art: Promise<ReadonlyMap<Art, Picture>> | null = null;
function loadArt(): Promise<ReadonlyMap<Art, Picture>> {
  art ??= (async () => {
    const out = new Map<Art, Picture>();
    await Promise.all(
      ROOMS.map(async (room) => {
        const image = new Image();
        image.src = `/art/rooms/${room}.svg`;
        await image.decode();
        out.set(room, sheet((c) => c.drawImage(image, 0, 0, S, S)));
      }),
    );
    const kitchen = out.get("kitchen")!;
    out.set("before", sheet((c) => {
      c.filter = "grayscale(.75) brightness(.72)";
      c.drawImage(kitchen.image, 0, 0, S, S);
      c.filter = "none";
      c.fillStyle = "rgba(58,44,32,.5)";
      for (const [x, y, r] of [[180, 610, 60], [330, 650, 34], [520, 600, 74], [660, 660, 40], [420, 500, 26], [250, 480, 18]]) {
        c.beginPath();
        c.ellipse(x, y, r, r * 0.5, 0.3, 0, 7);
        c.fill();
      }
    }));
    out.set("person", figure("#d9ccff", "#5a2bdc", false));
    out.set("team", figure("#cdeee6", "#0f7d6d", true));
    out.set("wipe", sheet((c) => {
      c.drawImage(kitchen.image, 0, 0, S, S);
      c.save();
      c.translate(430, 560);
      c.rotate(-0.35);
      c.fillStyle = "#fff4c9";
      c.beginPath();
      c.roundRect(-130, -70, 260, 140, 36);
      c.fill();
      c.fillStyle = "#e8b89a";
      c.beginPath();
      c.roundRect(-60, -120, 190, 130, 60);
      c.fill();
      c.restore();
    }));
    return out;
  })();
  return art;
}

const brand = { name: "Example Cleaning", main: "#5a2bdc", accent: "#ffd76a" };
const scene = (kind: Scene["kind"], seconds: number, more: Partial<Scene> = {}): Scene => ({ id: `${kind}${seconds}${more.say ?? more.show ?? ""}`, kind, seconds, say: "", show: "", film: "", ...more });
const base: Content = { hook: "", line: "", primaryText: "", headline: "", description: "", cta: "GET_QUOTE", points: ["Counters and sink", "Stovetop and hood", "Floors, edge to edge", "Bathrooms, top to bottom"], cards: [], scenes: [], look: { x: 0.5, y: 0.5, zoom: 1, text: "bottom" }, captions: true, sound: false, visual: "", sources: [] };
const END = scene("end", 2.4, { show: "Get your price" });
const DEMO: Record<Style, Partial<Content>> = {
  static: { hook: "A Saturday with nothing to scrub.", line: "Home cleaning near you", photoId: "living" },
  ugc_video: { hook: "", scenes: [scene("person", 3, { say: "How much of your Saturday goes to cleaning?", assetId: "person" }), scene("work", 3, { show: "Counters, stovetop, sink", assetId: "wipe" }), END] },
  animation: { scenes: [scene("points", 5.4, { show: "What's included" }), END] },
  before_after: { hook: "The same kitchen.", photoId: "before", afterId: "kitchen", cards: [{ id: "a", title: "Before", body: "" }, { id: "b", title: "After", body: "" }], scenes: [scene("wipe", 5, { show: "The same kitchen." }), END] },
  process_reel: { scenes: [scene("work", 4, { show: "One stovetop, start to finish", assetId: "wipe", from: 0, to: 8, speed: 2 }), END] },
  review_card: { hook: "In a customer's words", scenes: [scene("quote", 5), END] },
  service_carousel: { cards: [{ id: "1", title: "Room by room", body: "Swipe to see what's covered." }, { id: "2", title: "Kitchen", body: "Counters, sink, stovetop and floors.", assetId: "kitchen" }, { id: "3", title: "Bathrooms", body: "Tub, tile, mirrors and fixtures.", assetId: "bath" }, { id: "4", title: "Get your price", body: "Tell us about your home." }] },
  meet_team: { hook: "Meet the person at your door.", line: "", person: { name: "Hi, I'm Sam.", role: "I lead the morning crew", trust: "" }, photoId: "team", scenes: [scene("person", 4, { say: "Hi, I'm Sam. I lead the morning crew.", assetId: "team" }), END] },
};
const quote = { id: "x", text: "I came home and the kitchen looked like a kitchen again.", author: "An example", source: "not a real review", rating: null };

function useExample(style: Style, treatment: Treatment, size: Size): Ad | null {
  const font = useFont();
  const [pictures, setPictures] = useState<ReadonlyMap<Art, Picture> | null>(null);
  useEffect(() => {
    let gone = false;
    void loadArt().then((found) => (gone ? undefined : setPictures(found)), () => undefined);
    return () => {
      gone = true;
    };
  }, []);
  return useMemo(() => {
    if (!font || !pictures) return null;
    const output = treatmentOf(style, treatment).output;
    const content = { ...base, ...DEMO[style], ...(treatment === "type_only" ? { photoId: undefined } : {}), ...(treatment === "booking_steps" ? { points: ["Tell us about your home", "See your price", "Choose a day"], scenes: [scene("steps", 5, { show: "How it works" }), END] } : {}), ...(treatment === "schedule" ? { scenes: [scene("calendar", 4.6, { show: "Every two weeks, on your day" }), END] } : {}) };
    if (output !== "video") content.scenes = [];
    if (output !== "carousel") content.cards = [];
    return { size, style, treatment, content, brand, quote, disclosure: treatment === "ai_presenter" ? "AI presenter" : null, cta: "Get quote", host: "", picture: (id) => (id ? (pictures.get(id as Art) ?? null) : null), font };
  }, [font, pictures, style, treatment, size]);
}

/** Footage in an example is a drawing, so it is handed over as a picture. */
const withDrawnClips = (ad: Ad): Ad => ({ ...ad, content: { ...ad.content, scenes: ad.content.scenes.map((s) => (s.kind === "person" || s.kind === "work" ? { ...s, kind: "photo" as const, show: s.show || s.say, say: "" } : s)) } });

/** The still face of a style, for its tile. */
export function ExampleThumb({ style, treatment, size = "4x5", small, className }: { style: Style; treatment?: Treatment; size?: Size; small?: boolean; className?: string }) {
  const how = treatment ?? treatmentOf(style, "picture").id;
  const ad = useExample(style, how, size);
  const output = treatmentOf(style, how).output;
  const ratio = size === "4x5" ? "aspect-[4/5]" : size === "1x1" ? "aspect-square" : "aspect-[9/16]";
  return (
    <span className={cn("block overflow-hidden bg-brand-soft", ratio, className)}>
      {ad ? <StillPreview ad={output === "video" ? withDrawnClips(ad) : ad} {...(output === "video" ? { scene: 0 } : { card: style === "service_carousel" ? 1 : 0 })} scale={small ? 0.2 : 0.5} label="" /> : null}
    </span>
  );
}
const NONE = new Map<string, string>();

/** The whole example: a video plays, silently; a carousel is swiped. */
export function ExamplePlayer({ style, treatment }: { style: Style; treatment: Treatment }) {
  const output = treatmentOf(style, treatment).output;
  const ad = useExample(style, treatment, output === "video" ? "9x16" : "4x5");
  const calm = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  return (
    <div className={cn("mx-auto w-full overflow-hidden rounded-3xl border border-border bg-brand-soft", output === "video" ? "max-w-60" : "max-w-72")}>
      <p className="bg-card py-1.5 text-center text-xs font-semibold text-strong">Example</p>
      {!ad ? <span className="block aspect-[4/5]" /> : output === "video" ? <MotionPreview key={treatment} ad={withDrawnClips(ad)} clips={NONE} label={`Example of ${treatment.replace(/_/g, " ")}`} autoplay={!calm} /> : output === "carousel" ? <CarouselPreview ad={ad} label="Example carousel" /> : <StillPreview ad={ad} label="Example ad" />}
    </div>
  );
}
