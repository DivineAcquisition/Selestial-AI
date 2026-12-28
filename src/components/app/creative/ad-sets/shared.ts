"use client";

/** What the creative set screens share: one set as the server sees it, changing it, and turning an ad into something to draw. */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useMemo, useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { messageOf, useRun } from "@/components/app/form";
import type { Ad, Brand, Picture } from "@/lib/app/creative/draw";
import { drawingFont, readPicture } from "@/lib/app/creative/make";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import type { Size } from "../../../../../convex/lib/marketing/creative/catalog";
import { assetsIn, type Content } from "../../../../../convex/lib/marketing/creative/content";
import { META_CTA_WORDS } from "../../../../../convex/lib/marketing/spec";

export type CreativeSet = NonNullable<FunctionReturnType<typeof api.marketingCreativeSets.get>>;
export type SetItem = CreativeSet["items"][number];
export type Studio = FunctionReturnType<typeof api.marketingCreativeSets.studio>;
export type Ops = Parameters<ReturnType<typeof useMutation<typeof api.marketingCreativeSets.change>>>[0]["ops"];

export const card = "rounded-[1.75rem] border border-border bg-card p-4 shadow-(--elevation-xs) sm:p-6";
export const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500";

/**
 * One saved set, and changes to it one after another. Every change is saved as it is made, against the version last seen,
 * so a refresh loses nothing and an older screen can't write over a newer one.
 */
export function useSet(setId: Id<"marketingCreativeSets"> | null) {
  const { companyId } = useCompany();
  const set = useQuery(api.marketingCreativeSets.get, setId ? { companyId, setId } : "skip");
  const send = useMutation(api.marketingCreativeSets.change);
  const state = useRun();
  const latest = useRef(0);
  useEffect(() => {
    if (set) latest.current = Math.max(latest.current, set.revision);
  }, [set]);
  const change = (ops: Ops, confirm?: boolean) =>
    state.run(async () => {
      const out = await send({ companyId, setId: setId!, revision: latest.current, ops, ...(confirm ? { confirm } : {}) });
      latest.current = out.revision;
      return true;
    });
  return { set, change, busy: state.busy, error: state.error, setError: state.setError };
}
export type Changing = ReturnType<typeof useSet>;
/** Ads whose approval a change to the whole set would take away. */
export const approvedIn = (set: CreativeSet | null | undefined) => set?.items.filter((i) => i.approved).length ?? 0;

export function useFont(): string | null {
  const [font, setFont] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    void drawingFont().then((family) => (gone ? undefined : setFont(family)));
    return () => {
      gone = true;
    };
  }, []);
  return font;
}

/** The photos an ad uses, opened and ready to draw. Clips are opened by the player and the maker, not here. */
export function usePictures(content: Content | null, files: CreativeSet["files"]): { pictures: ReadonlyMap<string, Picture>; ready: boolean; error: string | null } {
  const wanted = useMemo(() => (content ? assetsIn(content).map((id) => files[id]).filter((f) => f?.url && f.kind !== "video") : []), [content, files]);
  const key = wanted.map((f) => f.id).join();
  const [loaded, setLoaded] = useState<{ key: string; pictures: ReadonlyMap<string, Picture>; error: string | null }>({ key: "", pictures: new Map(), error: null });
  const current = useRef(wanted);
  useEffect(() => {
    current.current = wanted;
  });
  useEffect(() => {
    let gone = false;
    const list = current.current;
    Promise.all(list.map(async (f) => [f.id, await readPicture(f.url!)] as const))
      .then((rows) => (gone ? undefined : setLoaded({ key, pictures: new Map(rows), error: null })))
      .catch((caught: unknown) => (gone ? undefined : setLoaded({ key, pictures: new Map(), error: messageOf(caught) })));
    return () => {
      gone = true;
    };
  }, [key]);
  return { pictures: loaded.pictures, ready: loaded.key === key, error: loaded.key === key ? loaded.error : null };
}

export const hostOf = (url: string) => url.replace(/^https:\/\/(www\.)?/, "").split(/[/?#]/)[0];
/** One ad at one size, as the drawing code takes it. */
export function adOf(input: { set: Pick<CreativeSet, "brief" | "brand">; item: Pick<SetItem, "style" | "treatment" | "quote" | "disclosure">; content: Content; size: Size; font: string; pictures: ReadonlyMap<string, Picture>; brand?: Brand }): Ad {
  const { set, item, content, size, font, pictures } = input;
  return { size, style: item.style, treatment: item.treatment, content, brand: set.brand, quote: item.quote, disclosure: item.disclosure, cta: META_CTA_WORDS[content.cta], host: set.brief.destination.kind === "website" ? hostOf(set.brief.destination.url) : "", picture: (id) => (id ? (pictures.get(id) ?? null) : null), font };
}

/** Something a model made is in it, wherever it was put in. */
export const hasAi = (asset: { provenance: "real" | "generated" | "mixed" | "own" }): boolean => asset.provenance === "generated" || asset.provenance === "mixed";
