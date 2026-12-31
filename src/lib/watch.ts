/** Asks the backend how it is and, only when it is well, checks in with the paging service (src/app/api/watch/route.ts). */
export type Watched = { ok: boolean; problem: string | null; /** Whether the paging service heard. "not_set": no address yet. */ checkedIn: "yes" | "no" | "not_set" };

async function problemWith(site: string, fetchImpl: typeof fetch): Promise<string | null> {
  try {
    const response = await fetchImpl(`${site}/health`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
    const body = (await response.json().catch(() => null)) as { ok?: unknown; reasons?: unknown } | null;
    if (response.status === 200 && body?.ok === true) return null;
    // The backend's own short codes, and nothing else it might say.
    const reasons = Array.isArray(body?.reasons) ? body.reasons.filter((code): code is string => typeof code === "string" && /^[a-z_]{1,40}$/.test(code)) : [];
    return reasons.length ? reasons.join(", ") : `answered ${response.status}`;
  } catch {
    return "did not answer";
  }
}

export async function watch({ site, heartbeat, fetchImpl = fetch, pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)) }: { site: string | null; heartbeat: string | undefined; fetchImpl?: typeof fetch; pause?: (ms: number) => Promise<void> }): Promise<Watched> {
  const address = heartbeat?.trim();
  const set = address !== undefined && /^https:\/\//.test(address);
  let problem = site ? await problemWith(site, fetchImpl) : "no backend address";
  if (site && problem) {
    await pause(10_000);
    problem = await problemWith(site, fetchImpl);
  }
  if (problem) {
    console.error(JSON.stringify({ watch: "backend", problem }));
    return { ok: false, problem, checkedIn: set ? "no" : "not_set" };
  }
  if (!set) return { ok: true, problem: null, checkedIn: "not_set" };
  const heard = await fetchImpl(address, { cache: "no-store", signal: AbortSignal.timeout(10_000) }).then((response) => response.ok, () => false);
  if (!heard) console.error(JSON.stringify({ watch: "heartbeat", problem: "the paging service did not take the check-in" }));
  return { ok: true, problem: null, checkedIn: heard ? "yes" : "no" };
}
