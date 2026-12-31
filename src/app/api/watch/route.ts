import { createHash, timingSafeEqual } from "node:crypto";

import { internalBuild } from "@/lib/app/internal-build";
import { serverBackendUrl } from "@/lib/app/server-backend";
import { backendSite } from "@/lib/status";
import { watch } from "@/lib/watch";

/**
 * Vercel's scheduled look at the backend (vercel.json, every five minutes; docs/operations/06-heartbeat.md). While all is
 * well it checks in with the paging service, which calls a person when the check-ins stop, so a dead backend, a dead
 * website and a dead schedule all reach someone the same way. Only Vercel may ask: it sends CRON_SECRET.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const answer = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store", "x-robots-tag": "noindex" } });
const same = (a: string, b: string) => timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());

export async function GET(request: Request) {
  // The demo and sandbox sites are built from the same files, and previews watch nothing.
  if (internalBuild() !== null || process.env.VERCEL_ENV !== "production") return answer({ skipped: "not_production" });
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return answer({ skipped: "no_cron_secret" });
  if (!same(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) return answer({ error: "not_allowed" }, 401);
  const result = await watch({ site: backendSite(serverBackendUrl()), heartbeat: process.env.UPTIME_HEARTBEAT_URL });
  return answer(result, result.ok ? 200 : 503);
}
