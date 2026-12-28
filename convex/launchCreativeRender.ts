"use node";
/**
 * Draws one marketing draft and checks the finished file before anyone is told it exists: it is read back from its own
 * bytes, and must be the right size, the right length and have every frame. Needs a Node action for its memory; each
 * video takes well under a minute (lib/launch/creative/raster.ts).
 */
import { v } from "convex/values";

import "./lib/presenter/identity";
import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";
import { claimProblems, isVideo, type Slot } from "./lib/launch/creative/concepts";
import { drawImage, type Logo } from "./lib/launch/creative/draw";
import { drawFilm } from "./lib/launch/creative/film";
import { readMp4, readPng, toMp4, toPng } from "./lib/launch/creative/raster";

/** Width and height from a PNG, JPEG or WebP's own header. Null for anything else: the name is drawn instead. */
function sizeOf(bytes: Uint8Array): { width: number; height: number; type: string } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length > 24 && view.getUint32(0) === 0x89504e47) return { width: view.getUint32(16), height: view.getUint32(20), type: "image/png" };
  if (bytes.length > 4 && view.getUint16(0) === 0xffd8) {
    let at = 2;
    while (at + 9 < bytes.length) {
      if (bytes[at] !== 0xff) return null;
      const marker = bytes[at + 1];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { width: view.getUint16(at + 7), height: view.getUint16(at + 5), type: "image/jpeg" };
      at += 2 + view.getUint16(at + 2);
    }
  }
  return null;
}

export const draw = internalAction({
  args: { creativeId: v.id("launchCreatives"), ticket: v.string() },
  handler: async (ctx, args): Promise<string> => {
    const work = await ctx.runMutation(internal.launchCreative.context, args);
    if (!work) return "not_current";
    const stop = async (words: string, retry: boolean) => {
      await ctx.runMutation(internal.launchCreative.failed, { ...args, words, retry });
      return retry ? "retrying" : "failed";
    };
    const claims = claimProblems(work.concept, work.brand.company);
    if (claims.length) return stop(`"${claims[0].slice(0, 60)}" says something your records don't confirm, so it wasn't drawn.`, false);
    try {
      let logo: Logo | null = null;
      if (work.brand.logoId) {
        const blob = await ctx.storage.get(work.brand.logoId);
        const bytes = blob ? new Uint8Array(await blob.arrayBuffer()) : null;
        const size = bytes ? sizeOf(bytes) : null;
        if (bytes && size) logo = { data: `data:${size.type};base64,${Buffer.from(bytes).toString("base64")}`, width: size.width, height: size.height };
      }
      const brand = { company: work.brand.company, color: work.brand.color, accent: work.brand.accent, logo };
      let bytes: Uint8Array;
      let file: { width: number; height: number; seconds?: number; frames?: number; bytes: number };
      const video = isVideo(work.slot as Slot);
      if (video) {
        const film = drawFilm(work.concept, brand, work.style);
        if (film.problems.length) return stop(`Its words don't fit: ${film.problems[0]}.`, false);
        bytes = await toMp4({ ...film, onSecond: async () => void (await ctx.runMutation(internal.launchCreative.beat, args)) });
        const read = readMp4(bytes);
        if (!read || read.width !== film.width || read.height !== film.height || read.frames !== film.frames || Math.abs(read.seconds - film.seconds) > 0.2) return stop("The finished video didn't pass its check.", true);
        file = { ...read, bytes: bytes.length };
      } else {
        const image = drawImage(work.concept, brand);
        if (image.problems.length) return stop(`Its words don't fit: ${image.problems[0]}.`, false);
        bytes = (await toPng(image.svg)).bytes;
        const read = readPng(bytes);
        if (!read || read.width !== image.width || read.height !== image.height) return stop("The finished image didn't pass its check.", true);
        file = { ...read, bytes: bytes.length };
      }
      const contentType = video ? "video/mp4" : "image/png";
      const storageId = await ctx.storage.store(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: contentType }));
      return (await ctx.runMutation(internal.launchCreative.done, { ...args, storageId, contentType, file })) ? "ready" : "not_current";
    } catch (error) {
      console.error("A marketing draft couldn't be drawn.", { creativeId: args.creativeId, error: error instanceof Error ? error.message : String(error) });
      return stop("Drawing stopped partway. Try it again.", true);
    }
  },
});
