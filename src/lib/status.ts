/**
 * What the public status page shows (src/app/status), read from the backend's GET /status and GET /health. The page is
 * served by Vercel and the backend is Convex, so when the backend doesn't answer the page still can, and says so.
 */
import { DEPLOYMENT_DOMAINS } from "../../convex/lib/environment";

export const PARTS = ["website", "work", "agents", "texting", "email"] as const;
export type PartId = (typeof PARTS)[number];
/** down: it isn't answering at all. unknown: the backend that would say isn't answering. */
export type PartState = "ok" | "trouble" | "down" | "unknown";
export type Part = { id: PartId; name: string; state: PartState; words: string; since: number | null };
export type Status = { overall: "ok" | "trouble" | "down"; parts: Part[]; checkedAt: number };

const NAMES: Record<PartId, string> = { website: "Website and app", work: "Your records and scheduled work", agents: "Agents", texting: "Texting", email: "Email" };
/** Only what the page knows. In an outage nobody has looked yet, so it never says that nothing is lost or that someone is on it. */
const WORDS: Record<PartId, Partial<Record<PartState, string>>> = {
  website: { trouble: "Some pages aren't opening.", down: "Pages open, but what's inside them won't load." },
  work: { trouble: "Scheduled work is running late. Your records open as usual.", down: "Your records can't be reached right now." },
  agents: { trouble: "Agents are slower than usual or can't finish some requests." },
  texting: { trouble: "Texts are waiting and will go out by themselves. Nothing needs sending again." },
  email: { trouble: "Emails are waiting and will go out by themselves. Nothing needs sending again." },
};
const partOf = (id: PartId, state: PartState, since: number | null = null): Part => ({ id, name: NAMES[id], state, since, words: state === "ok" ? "Working" : state === "unknown" ? "Can't be checked right now." : (WORDS[id][state] ?? "Having trouble.") });

/** The backend's HTTP address, from the client address the site is built with. */
export function backendSite(url: string | null | undefined): string | null {
  const host = /^https:\/\/([a-z0-9.-]+)\/?$/i.exec(url?.trim() ?? "")?.[1].toLowerCase();
  const name = host ? (/^([a-z0-9-]+)\.convex\.cloud$/.exec(host)?.[1] ?? DEPLOYMENT_DOMAINS[host]) : undefined;
  return name ? `https://${name}.convex.site` : null;
}

/** The page's answer from the backend's: `null` when the backend didn't answer. */
export function statusFrom(answer: unknown, now: number): Status {
  const parts = (answer as { parts?: Partial<Record<PartId, { state?: unknown; since?: unknown }>> | null } | null)?.parts;
  if (!parts) return { overall: "down", checkedAt: now, parts: PARTS.map((id) => partOf(id, id === "website" || id === "work" ? "down" : "unknown")) };
  const rows = PARTS.map((id) => partOf(id, parts[id]?.state === "ok" ? "ok" : parts[id]?.state === "trouble" ? "trouble" : "unknown", typeof parts[id]?.since === "number" ? (parts[id].since as number) : null));
  return { overall: rows.every((row) => row.state === "ok") ? "ok" : "trouble", checkedAt: now, parts: rows };
}

export async function readStatus(site: string | null, { fetchImpl = fetch, now = Date.now() }: { fetchImpl?: typeof fetch; now?: number } = {}): Promise<Status> {
  if (!site) return statusFrom(null, now);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetchImpl(`${site}/status`, { cache: "no-store", signal: AbortSignal.timeout(6_000) });
      if (response.ok) return statusFrom(await response.json(), now);
    } catch {
      // Asked once more, then it counts as not answering.
    }
  }
  return statusFrom(null, now);
}
