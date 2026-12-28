/** Stands in for drawing in tests that are about something else: instant, and it answers with the right shape. launchCreative.test.ts draws for real. */
const seen = new Map<string, object>();
const bytesFor = (kind: string, info: object) => { const name = `${kind}:${seen.size}`; seen.set(name, info); return new TextEncoder().encode(name); };
const infoOf = (bytes: Uint8Array) => (seen.get(new TextDecoder().decode(bytes)) as never) ?? null;
export const startRaster = async () => undefined;
export const toPng = async (svg: string) => { const [, width, height] = /width="(\d+)" height="(\d+)"/.exec(svg)!.map(Number); return { bytes: bytesFor("png", { width, height }), width, height }; };
export const toMp4 = async (film: { width: number; height: number; frames: number; fps: number }) => bytesFor("mp4", { width: film.width, height: film.height, frames: film.frames, seconds: film.frames / film.fps });
export const readPng = infoOf;
export const readMp4 = infoOf;
