"use client";

/**
 * Making files, one after another, in this browser. It goes on while the person looks at another screen of the app, and
 * its progress is kept outside any one screen. The server holds the truth: which outputs exist, which one this browser may
 * make, and whether its answer still counts.
 */
import { useMutation } from "convex/react";
import { useSyncExternalStore } from "react";

import { useCompany } from "@/components/app/company";
import { messageOf } from "@/components/app/form";
import { CantMake, drawingFont, makeStills, makeVideo, readFile, readPicture, Stopped, type Made } from "@/lib/app/creative/make";
import type { Picture } from "@/lib/app/creative/draw";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import type { Size } from "../../../../../convex/lib/marketing/creative/catalog";
import { assetsIn } from "../../../../../convex/lib/marketing/creative/content";
import { adOf, type CreativeSet, type SetItem } from "./shared";

type Job = { state: "waiting" | "making" | "saving"; share: number };
const jobs = new Map<string, Job>();
const controls = new Map<string, AbortController>();
let shown: ReadonlyMap<string, Job> = new Map();
const listeners = new Set<() => void>();
const note = (key: string, job: Job | null) => {
  if (job) jobs.set(key, job);
  else jobs.delete(key);
  shown = new Map(jobs);
  for (const tell of listeners) tell();
};
let line: Promise<unknown> = Promise.resolve();

export const jobKey = (revisionId: string, size: Size) => `${revisionId}:${size}`;
const none: ReadonlyMap<string, Job> = new Map();
export const useJobs = () =>
  useSyncExternalStore(
    (tell) => {
      listeners.add(tell);
      return () => listeners.delete(tell);
    },
    () => shown,
    () => none,
  );

export function useMaker() {
  const { companyId } = useCompany();
  const start = useMutation(api.marketingCreativeSets.startRender);
  const finish = useMutation(api.marketingCreativeSets.finishRender);
  const report = useMutation(api.marketingCreativeSets.reportRender);
  const uploadUrl = useMutation(api.creative.uploadUrl);
  const upload = async (blob: Blob) => {
    const response = await fetch(await uploadUrl({ companyId }), { method: "POST", headers: { "Content-Type": blob.type }, body: blob });
    if (!response.ok) throw new CantMake("The file was made but didn't upload. Check your connection and try again.");
    return ((await response.json()) as { storageId: string }).storageId as Id<"_storage">;
  };

  async function one(set: CreativeSet, item: SetItem, size: Size, takeOver: boolean, control: AbortController, problem: (words: string) => void) {
    const key = jobKey(item.revisionId!, size);
    try {
      if (control.signal.aborted) return;
      const begun = await start({ companyId, setId: set.id, itemId: item.id, revisionId: item.revisionId!, size, ...(takeOver ? { takeOver } : {}) });
      if (begun.state !== "yours") return;
      const { renderId } = begun;
      const token = begun.token!;
      note(key, { state: "making", share: 0 });
      // A long video says it is still going, so nobody else picks it up, and hears if it was stopped elsewhere.
      const beat = setInterval(() => void report({ companyId, renderId, token, state: "working" }).then((r) => (r.going ? undefined : control.abort())).catch(() => undefined), 60_000);
      try {
        const made = await draw(set, item, size, control.signal, (share) => note(key, { state: "making", share }));
        note(key, { state: "saving", share: 1 });
        const files = [];
        for (const f of made.files) files.push({ storageId: await upload(f.blob), width: f.width, height: f.height });
        const poster = made.poster ? { storageId: await upload(made.poster.blob), width: made.poster.width, height: made.poster.height } : undefined;
        await finish({ companyId, renderId, token, files, ...(poster ? { poster } : {}), ...(made.seconds ? { seconds: made.seconds } : {}), ...(made.sound !== undefined ? { sound: made.sound } : {}), ...(made.note ? { note: made.note } : {}) });
      } catch (caught) {
        const stopped = caught instanceof Stopped || control.signal.aborted;
        const words = messageOf(caught);
        await report({ companyId, renderId, token, state: stopped ? "cancelled" : "failed", ...(stopped ? {} : { problem: words }) }).catch(() => { /* The render already says it failed; the server gives up on it by itself. */ });
      } finally {
        clearInterval(beat);
      }
    } catch (caught) {
      problem(messageOf(caught));
    } finally {
      note(key, null);
      controls.delete(key);
    }
  }

  return {
    /** Asks for outputs. One that is already made, waiting or being made is left alone. */
    make: (set: CreativeSet, wanted: { item: SetItem; size: Size; takeOver?: boolean }[], problem: (words: string) => void) => {
      for (const { item, size, takeOver } of wanted) {
        const key = jobKey(item.revisionId!, size);
        if (controls.has(key)) continue;
        const control = new AbortController();
        controls.set(key, control);
        note(key, { state: "waiting", share: 0 });
        line = line.then(() => one(set, item, size, takeOver ?? false, control, problem));
      }
    },
    stop: (item: SetItem, size: Size) => {
      const key = jobKey(item.revisionId!, size);
      controls.get(key)?.abort();
      if (jobs.get(key)?.state === "waiting") note(key, null);
    },
  };
}

async function draw(set: CreativeSet, item: SetItem, size: Size, signal: AbortSignal, onProgress: (share: number) => void): Promise<Made> {
  const content = item.content!;
  const pictures = new Map<string, Picture>();
  const clips = new Map<string, Blob>();
  for (const id of assetsIn(content)) {
    const file = set.files[id];
    if (!file?.url) throw new CantMake(`"${file?.label ?? "A file"}" is still being checked. Try again in a minute.`);
    if (file.kind === "video") clips.set(id, await readFile(file.url));
    else pictures.set(id, await readPicture(file.url));
  }
  const ad = adOf({ set, item, content, size, font: await drawingFont(), pictures });
  if (item.output === "video") return makeVideo(ad, clips, { onProgress, signal });
  return makeStills(ad, item.output === "carousel" ? content.cards.length : 1);
}
