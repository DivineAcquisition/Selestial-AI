/**
 * Where Selestial's own ad renderer is (scripts/render-worker), and the calls made to it. Three settings on the Convex
 * deployment: RENDER_WORKER=on, RENDER_WORKER_URL and RENDER_WORKER_TOKEN (32 characters or more). Files are handed to
 * the worker and taken back; it is never given a web address, a company or a person, and it can reach nothing else.
 */
import type { RenderPlan } from "../creative/manifest";

type Env = Record<string, string | undefined>;
export type Worker = { url: string; token: string };

export function renderWorker(env: Env = process.env): Worker | null {
  const url = env.RENDER_WORKER_URL?.trim().replace(/\/+$/, "") ?? "";
  const token = env.RENDER_WORKER_TOKEN?.trim() ?? "";
  if (env.RENDER_WORKER?.trim().toLowerCase() !== "on" || token.length < 32) return null;
  // Plain http only to this machine, for local development.
  return /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(url) || /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url) ? { url, token } : null;
}

export type RenderOutput = { name: string; contentType: string; size: number; width: number; height: number; durationMs: number };
export type RenderState = { state: "waiting" | "working" } | { state: "done"; outputs: RenderOutput[] } | { state: "failed"; words: string } | { state: "missing" } | { state: "unreachable" };

async function ask(worker: Worker, path: string, init: RequestInit & { timeoutMs: number }): Promise<Response | null> {
  try {
    return await fetch(`${worker.url}${path}`, { ...init, redirect: "error", signal: AbortSignal.timeout(init.timeoutMs), headers: { Authorization: `Bearer ${worker.token}`, ...(init.headers as Record<string, string> | undefined) } });
  } catch {
    return null;
  }
}

/** Opens a render by its own key. Opening the same key again finds the one already there. */
export async function openRender(worker: Worker, key: string, plans: RenderPlan[]): Promise<{ ok: true; needs: string[] } | { ok: false; retry: boolean }> {
  const response = await ask(worker, `/renders/${key}`, { method: "PUT", body: JSON.stringify({ plans }), headers: { "Content-Type": "application/json" }, timeoutMs: 30_000 });
  if (!response) return { ok: false, retry: true };
  if (!response.ok) return { ok: false, retry: response.status >= 500 || response.status === 429 };
  const body = (await response.json().catch(() => null)) as { needs?: unknown } | null;
  return Array.isArray(body?.needs) ? { ok: true, needs: body.needs.filter((id): id is string => typeof id === "string") } : { ok: false, retry: false };
}
export async function giveFile(worker: Worker, key: string, id: string, bytes: Blob): Promise<boolean> {
  const response = await ask(worker, `/renders/${key}/files/${id}`, { method: "PUT", body: bytes, headers: { "Content-Type": "application/octet-stream" }, timeoutMs: 120_000 });
  return response?.ok ?? false;
}
export async function startRender(worker: Worker, key: string): Promise<boolean> {
  return (await ask(worker, `/renders/${key}/start`, { method: "POST", timeoutMs: 30_000 }))?.ok ?? false;
}
export async function readRender(worker: Worker, key: string): Promise<RenderState> {
  const response = await ask(worker, `/renders/${key}`, { method: "GET", timeoutMs: 30_000 });
  if (!response) return { state: "unreachable" };
  if (response.status === 404) return { state: "missing" };
  if (!response.ok) return { state: "unreachable" };
  const body = (await response.json().catch(() => null)) as { state?: unknown; outputs?: unknown; words?: unknown } | null;
  if (body?.state === "waiting" || body?.state === "working") return { state: body.state };
  if (body?.state === "failed") return { state: "failed", words: "The ad couldn't be put together from these pieces." };
  if (body?.state === "done" && Array.isArray(body.outputs)) return { state: "done", outputs: body.outputs as RenderOutput[] };
  return { state: "unreachable" };
}
export async function takeOutput(worker: Worker, key: string, name: string): Promise<Uint8Array | null> {
  const response = await ask(worker, `/renders/${key}/outputs/${name}`, { method: "GET", timeoutMs: 120_000 });
  return response?.ok ? new Uint8Array(await response.arrayBuffer()) : null;
}
/** Tells the worker its files are no longer needed. It also clears them by itself. */
export async function dropRender(worker: Worker, key: string): Promise<void> {
  await ask(worker, `/renders/${key}`, { method: "DELETE", timeoutMs: 15_000 });
}
