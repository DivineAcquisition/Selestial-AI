/**
 * Which internal site this build is (docs/environments/00-overview.md): the presenter demo
 * (NEXT_PUBLIC_PRESENTER_DEMO=on, demo.selestial.io), the sandbox (NEXT_PUBLIC_SANDBOX=on, sandbox.selestial.io), or
 * neither (production and every preview). Like presenterDemoBuild, this only decides what the browser shows and
 * which pages are served: whether a backend IS the demo or the sandbox, and who may use it, is decided by the
 * backend alone (convex/lib/presenter/identity.ts, internalGate.ts).
 *
 * The values are read as `process.env.NAME` so Next.js inlines them at build time.
 */
import { presenterDemoBuild } from "./presenter-demo";

export type InternalBuild = "demo" | "sandbox" | null;

export function sandboxBuild(env: Record<string, string | undefined> = { NEXT_PUBLIC_SANDBOX: process.env.NEXT_PUBLIC_SANDBOX }): boolean {
  return env.NEXT_PUBLIC_SANDBOX?.trim().toLowerCase() === "on";
}

export function internalBuild(env?: Record<string, string | undefined>): InternalBuild {
  const demo = presenterDemoBuild(env);
  const sandbox = sandboxBuild(env);
  // A build that claims both is neither: scripts/build.mjs refuses it before this could matter.
  if (demo && sandbox) return null;
  return demo ? "demo" : sandbox ? "sandbox" : null;
}
