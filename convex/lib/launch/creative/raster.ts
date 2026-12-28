/**
 * SVG to files: PNG for the images, H.264 MP4 for the videos. Used only by convex/launchCreativeRender.ts, with two
 * open-source parts and no provider: resvg draws a frame and h264-mp4-encoder (minih264) writes the video. Both are
 * WebAssembly, so nothing depends on the machine, and each frame's memory is given back at once: a Convex Node action has
 * 512 MB, and a video is several hundred frames of 8 MB.
 */
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import { inflateSync } from "fflate";
import { createH264MP4Encoder } from "h264-mp4-encoder";

import { BODY_FAMILY, BODY_TTF, HEAVY_TTF } from "./fontData";
import { RESVG_WASM } from "./rasterWasm";
import { FAMILY, fromBase64, widthOf } from "./type";

let fonts: Uint8Array[] = [];
const open = (svg: string) => new Resvg(svg, { font: { fontBuffers: fonts, loadSystemFonts: false, defaultFontFamily: BODY_FAMILY } });

let ready: Promise<void> | null = null;
/** Starts the rasterizer once per machine, and proves the fonts loaded: a missing one is replaced without a word. */
export function startRaster(): Promise<void> {
  return (ready ??= (async () => {
    await initWasm(inflateSync(fromBase64(RESVG_WASM)) as BufferSource as never);
    fonts = [fromBase64(BODY_TTF), fromBase64(HEAVY_TTF)];
    for (const weight of ["body", "heavy"] as const) {
      const sample = "HHamburgefonstivH";
      const drawing = open(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="200"><text x="10" y="120" font-family="${FAMILY[weight]}" font-size="100">${sample}</text></svg>`);
      const box = drawing.getBBox();
      const wanted = widthOf(sample, 100, weight);
      const width = box?.width ?? 0;
      drawing.free();
      if (Math.abs(width - wanted) > wanted * 0.03) throw new Error("The ad fonts didn't load, so nothing was drawn.");
    }
  })().catch((error) => {
    ready = null;
    throw error;
  }));
}

function render<T>(svg: string, take: (image: ReturnType<InstanceType<typeof Resvg>["render"]>) => T): T {
  const drawing = open(svg);
  const image = drawing.render();
  try {
    return take(image);
  } finally {
    image.free();
    drawing.free();
  }
}

export async function toPng(svg: string): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  await startRaster();
  return render(svg, (image) => ({ bytes: image.asPng(), width: image.width, height: image.height }));
}

/** What a finished file is, read back from its own bytes and not from what was asked for. */
export function readPng(bytes: Uint8Array): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return bytes.length > 1000 && view.getUint32(0) === 0x89504e47 && view.getUint32(bytes.length - 8) === 0x49454e44 ? { width: view.getUint32(16), height: view.getUint32(20) } : null;
}

export async function toMp4(input: { width: number; height: number; fps: number; frames: number; frame: (index: number) => string; onSecond?: (index: number) => Promise<void> }): Promise<Uint8Array> {
  await startRaster();
  const encoder = await createH264MP4Encoder();
  try {
    encoder.width = input.width;
    encoder.height = input.height;
    encoder.frameRate = input.fps;
    encoder.quantizationParameter = 24;
    encoder.speed = 4;
    encoder.groupOfPictures = input.fps * 2;
    encoder.initialize();
    let key = "";
    let pixels = new Uint8Array(0);
    for (let i = 0; i < input.frames; i += 1) {
      const svg = input.frame(i);
      // A held frame is drawn once.
      if (svg !== key) {
        pixels = render(svg, (image) => image.pixels as Uint8Array<ArrayBuffer>);
        key = svg;
      }
      if (pixels.length !== input.width * input.height * 4) throw new Error(`Frame ${i} is the wrong size.`);
      encoder.addFrameRgba(pixels);
      if (input.onSecond && i % input.fps === 0) await input.onSecond(i);
    }
    return encoder.finalize() as Uint8Array;
  } finally {
    encoder.delete();
  }
}

/** Size, length and picture count of a finished MP4, read from its own index (moov): a truncated file has none. */
export function readMp4(bytes: Uint8Array): { width: number; height: number; seconds: number; frames: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const found: { width?: number; height?: number; seconds?: number; frames?: number } = {};
  const walk = (from: number, to: number) => {
    let at = from;
    while (at + 8 <= to) {
      let size = view.getUint32(at);
      const type = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]);
      if (size === 1) size = Number(view.getBigUint64(at + 8));
      if (size === 0) size = to - at;
      if (size < 8 || at + size > to) return;
      if (["moov", "trak", "mdia", "minf", "stbl"].includes(type)) walk(at + 8, at + size);
      if (type === "mdhd") {
        const long = bytes[at + 8] === 1;
        const scale = view.getUint32(at + (long ? 28 : 20));
        found.seconds = (long ? Number(view.getBigUint64(at + 32)) : view.getUint32(at + 24)) / scale;
      }
      if (type === "stsz") found.frames = view.getUint32(at + 16);
      if (type === "avc1") {
        found.width = view.getUint16(at + 32);
        found.height = view.getUint16(at + 34);
      }
      if (type === "stsd") walk(at + 16, at + size);
      at += size;
    }
  };
  walk(0, bytes.length);
  return found.width && found.height && found.seconds && found.frames ? (found as { width: number; height: number; seconds: number; frames: number }) : null;
}
