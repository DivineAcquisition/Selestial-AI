/**
 * Which backend a run is about: the throwaway one on this machine, or (NOTICE_TARGET=sandbox) the hosted sandbox. Decided
 * from the key and the name alone, before anything is asked of it. There is no way to name another one.
 */
import { savedBackend, SITE_URL_, URL_ } from "./container";

export const SANDBOX = "terrific-avocet-835";
export type Target = { kind: "local" | "sandbox"; url: string; site: string; key: string };
export const hosted = process.env.NOTICE_TARGET === "sandbox";

export function target(): Target {
  if (!hosted) {
    const saved = savedBackend();
    if (!saved) throw new Error("The backend isn't running (setup.ts starts it).");
    return { kind: "local", url: URL_, site: SITE_URL_, key: saved.key };
  }
  const key = (process.env.CONVEX_DEV_DEPLOY_KEY ?? "").trim();
  const name = /^dev:([a-z0-9-]+)\|/.exec(key)?.[1];
  if (name !== SANDBOX) throw new Error("CONVEX_DEV_DEPLOY_KEY isn't the sandbox's development key. Nothing was asked of any backend.");
  return { kind: "sandbox", url: `https://${SANDBOX}.convex.cloud`, site: `https://${SANDBOX}.convex.site`, key };
}
