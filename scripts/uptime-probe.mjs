#!/usr/bin/env node
/**
 * The outside monitor's probe (.github/workflows/uptime.yml). Reads only public addresses:
 *
 *  - the backend's minimal health answer, `{ ok }` plus short reason codes (convex/http.ts /health);
 *  - the public site's home page;
 *  - the product's sign-in page, which must answer (it redirects signed-out visitors, never 5xx).
 *
 * Each target gets two tries ten seconds apart, so one dropped request is not an outage. Prints
 * `ok=true|false` and `summary=…` for GitHub Actions. Override targets with UPTIME_TARGETS (JSON).
 */
const DEFAULT_TARGETS = [
  { name: "Backend health", url: "https://stoic-gazelle-731.convex.site/health", expect: "health" },
  { name: "Public site", url: "https://www.selestial.io/", expect: "page" },
  { name: "Sign-in", url: "https://www.selestial.io/app", expect: "reachable" },
];

export function judge(target, status, body) {
  if (target.expect === "health") {
    if (status !== 200) return `answered ${status}`;
    try {
      const parsed = JSON.parse(body);
      if (parsed.ok !== true) return `not ok (${(parsed.reasons ?? []).join(", ") || "no reason given"})`;
      return null;
    } catch {
      return "answered something that is not the health record";
    }
  }
  if (target.expect === "page") return status === 200 ? null : `answered ${status}`;
  return status >= 200 && status < 400 ? null : `answered ${status}`;
}

async function once(target, fetchImpl) {
  try {
    const response = await fetchImpl(target.url, { redirect: "manual", signal: AbortSignal.timeout(15_000), headers: { "user-agent": "selestial-uptime-monitor" } });
    return judge(target, response.status, await response.text());
  } catch (error) {
    return `did not answer (${error?.name === "TimeoutError" ? "timed out" : "connection failed"})`;
  }
}

export async function probe(targets = DEFAULT_TARGETS, { fetchImpl = fetch, pause = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const lines = [];
  let ok = true;
  for (const target of targets) {
    let problem = await once(target, fetchImpl);
    if (problem) {
      await pause(10_000);
      problem = await once(target, fetchImpl);
    }
    if (problem) ok = false;
    lines.push(`${problem ? "FAIL" : "ok"} ${target.name}: ${problem ?? "fine"}`);
  }
  return { ok, summary: lines.join("; ") };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const targets = process.env.UPTIME_TARGETS ? JSON.parse(process.env.UPTIME_TARGETS) : DEFAULT_TARGETS;
  const result = await probe(targets);
  console.log(`ok=${result.ok}`);
  console.log(`summary=${result.summary.replace(/\n/g, " ")}`);
}
