import { createHash } from "node:crypto";

import { ConvexHttpClient } from "convex/browser";

import { serverBackendUrl } from "@/lib/app/server-backend";
import { parseProgressBody, MAX_PROGRESS_BYTES } from "@/lib/demo/progress-payload";

import { api } from "../../../../../convex/_generated/api";

/**
 * Watch progress from /demo. Same-origin only, fail closed if Convex or the shared secret is missing,
 * and never returns contact data. sendBeacon posts a JSON Blob (sometimes as text/plain), so the body
 * is read as text.
 */
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store", "x-robots-tag": "noindex" };

function sameSite(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

const answer = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE });

export async function POST(request: Request) {
  if (!sameSite(request)) return answer({ ok: false }, 403);
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_PROGRESS_BYTES) return answer({ ok: false }, 413);

  const raw = await request.text();
  if (raw.length > MAX_PROGRESS_BYTES) return answer({ ok: false }, 413);
  const payload = parseProgressBody(raw);
  if (!payload) return answer({ ok: false }, 400);

  const url = serverBackendUrl();
  const secret = process.env.PUBLIC_FORM_SECRET?.trim();
  if (!url || !secret) return answer({ ok: false }, 503);

  const visitor = request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const visitorKey = createHash("sha256").update(visitor).digest("hex").slice(0, 32);

  try {
    const result = await new ConvexHttpClient(url).mutation(api.demoVideo.record, {
      cid: payload.cid,
      intervals: payload.intervals,
      visitorKey,
      secret,
    });
    if (!result.ok && result.reason === "limited") return answer({ ok: false }, 429);
    if (!result.ok && result.reason === "invalid") return answer({ ok: false }, 400);
    if (!result.ok) return answer({ ok: false }, 503);
    return answer({ ok: true });
  } catch {
    return answer({ ok: false }, 503);
  }
}
