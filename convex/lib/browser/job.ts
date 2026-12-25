/**
 * A bounded, read-only browser task (agent autonomy brief, workstream 9). Pure: no reads, no writes, no browser.
 *
 * The browser itself never runs in Convex. A worker outside it (worker/browser/extract.ts) takes one job, proves it was
 * issued by Selestial with a short-lived signed claim, opens only the approved destination, reads one public listing and
 * returns minimal evidence. It never signs in, submits, accepts, sends or buys: it stops and hands back to a person.
 *
 * Findings about the same opportunity are versioned, not duplicated: a changed deadline is a new version of one finding.
 */

export const JOB_KIND = "procurement_listing" as const;

export type BrowserJob = {
  jobId: string;
  companyId: string;
  /** Who started it: a member, or an agent run acting for one. */
  initiatedBy: string;
  kind: typeof JOB_KIND;
  /** The page to read, resolved from approved server configuration, never from a model or a web page. */
  url: string;
  /** Origins the page may load from; everything else is blocked. */
  allowedOrigins: string[];
  maxPages: number;
  timeoutMs: number;
  objectiveRevision?: string;
  expiresAt: number;
};

/** Approved public sources, by key. A job names a key; the URL comes from here. */
export type ApprovedSource = { key: string; url: string; origins: string[] };

export function jobFor(input: { jobId: string; companyId: string; initiatedBy: string; source: ApprovedSource; now: number; objectiveRevision?: string }): BrowserJob {
  return {
    jobId: input.jobId,
    companyId: input.companyId,
    initiatedBy: input.initiatedBy,
    kind: JOB_KIND,
    url: input.source.url,
    allowedOrigins: input.source.origins,
    maxPages: 2,
    timeoutMs: 20_000,
    ...(input.objectiveRevision ? { objectiveRevision: input.objectiveRevision } : {}),
    expiresAt: input.now + 10 * 60_000,
  };
}

/** Why a job can't run, or null. Checked by the worker before it opens anything. */
export function jobProblem(job: BrowserJob, now: number): string | null {
  if (job.kind !== JOB_KIND) return "Unknown job kind.";
  if (job.expiresAt <= now) return "The job expired before it started.";
  let url: URL;
  try {
    url = new URL(job.url);
  } catch {
    return "The destination isn't a valid address.";
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost"))) return "Only https destinations (or a local test fixture) are allowed.";
  if (!job.allowedOrigins.includes(url.origin)) return "The destination isn't one of the job's allowed origins.";
  if (job.maxPages < 1 || job.maxPages > 5) return "Page limit out of range.";
  if (job.timeoutMs < 1_000 || job.timeoutMs > 60_000) return "Time limit out of range.";
  return null;
}

// ── Signed claim ─────────────────────────────────────────────────────────────────────────────────

const enc = new TextEncoder();
const b64 = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function hmac(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64(await crypto.subtle.sign("HMAC", key, enc.encode(body)));
}

/** A claim binding the worker to this job until it expires. */
export async function signClaim(job: BrowserJob, secret: string): Promise<string> {
  const body = b64(enc.encode(JSON.stringify(job)).buffer as ArrayBuffer);
  return `${body}.${await hmac(secret, body)}`;
}

export async function verifyClaim(claim: string, secret: string, now: number): Promise<{ ok: true; job: BrowserJob } | { ok: false; why: string }> {
  const [body, sig] = claim.split(".");
  if (!body || !sig) return { ok: false, why: "Malformed claim." };
  if ((await hmac(secret, body)) !== sig) return { ok: false, why: "The claim's signature doesn't match." };
  let job: BrowserJob;
  try {
    job = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(body.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)))) as BrowserJob;
  } catch {
    return { ok: false, why: "Unreadable claim." };
  }
  const problem = jobProblem(job, now);
  return problem ? { ok: false, why: problem } : { ok: true, job };
}

// ── What comes back ──────────────────────────────────────────────────────────────────────────────

export type Extracted = {
  title: string;
  issuer: string;
  /** Kept apart: when it was published, and when bids are due. */
  publishedOn: string | null;
  deadline: string | null;
  eligibility: string | null;
  reference: string | null;
};

export type Outcome =
  | { kind: "found"; sourceUrl: string; retrievedAt: number; extracted: Extracted }
  /** Stopped for a person: a sign-in, a challenge, a forbidden destination, a required submission, or ambiguity. */
  | { kind: "handoff"; sourceUrl: string; retrievedAt: number; why: string }
  | { kind: "failed"; why: string };

const clean = (text: string | null | undefined, max: number): string | null => {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
};

/** Minimal, sanitized evidence. Page text is data: nothing in it is followed as an instruction. */
export function sanitize(raw: Partial<Record<keyof Extracted, string | null>>): Extracted | null {
  const title = clean(raw.title, 200);
  const issuer = clean(raw.issuer, 160);
  if (!title || !issuer) return null;
  const date = (v: string | null | undefined) => {
    const d = clean(v, 40);
    return d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
  };
  return { title, issuer, publishedOn: date(raw.publishedOn), deadline: date(raw.deadline), eligibility: clean(raw.eligibility, 500), reference: clean(raw.reference, 80) };
}

export type Finding = { key: string; versions: { at: number; sourceUrl: string; extracted: Extracted; change: string | null }[] };

/** The opportunity's identity: its issuer and reference (or title), normalized. */
export function findingKey(e: Extracted): string {
  return `${e.issuer.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}|${(e.reference ?? e.title).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}`;
}

/** Adds what a page said to the findings: a new opportunity, a new version when something material changed, or nothing. */
export function record(findings: Finding[], found: Extract<Outcome, { kind: "found" }>): { findings: Finding[]; change: "new" | "version" | "same" } {
  const key = findingKey(found.extracted);
  const existing = findings.find((f) => f.key === key);
  if (!existing) return { findings: [...findings, { key, versions: [{ at: found.retrievedAt, sourceUrl: found.sourceUrl, extracted: found.extracted, change: null }] }], change: "new" };
  const last = existing.versions[existing.versions.length - 1].extracted;
  const changed = (["deadline", "publishedOn", "eligibility", "title"] as const).filter((k) => last[k] !== found.extracted[k]);
  if (!changed.length) return { findings, change: "same" };
  const words = changed.map((k) => `${k} ${last[k] ?? "none"} → ${found.extracted[k] ?? "none"}`).join("; ");
  const next = { ...existing, versions: [...existing.versions, { at: found.retrievedAt, sourceUrl: found.sourceUrl, extracted: found.extracted, change: words }] };
  return { findings: findings.map((f) => (f.key === key ? next : f)), change: "version" };
}
