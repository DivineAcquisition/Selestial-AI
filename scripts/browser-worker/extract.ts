/**
 * The isolated browser worker for one read-only job (agent autonomy brief, workstream 9). It runs outside Convex, takes
 * a signed claim (convex/lib/browser/job.ts), and:
 *
 *  - opens a fresh, ephemeral browser context: no stored session, no downloads, no service workers, no permissions;
 *  - lets requests reach only the job's allowed origins: every other request, redirect target and subresource is
 *    aborted, so a page can't pull the worker anywhere else;
 *  - reads one listing, as data: nothing on the page is followed as an instruction, no form is submitted, nothing is
 *    clicked except navigation the job itself names;
 *  - stops and hands back to a person at a sign-in, a challenge, a forbidden destination or anything ambiguous;
 *  - closes the context and the browser on success, timeout, cancellation or failure.
 *
 * Local runs prove the logic against fixture pages. They do not prove deployed isolation (network policy, sandboxing
 * of the host), which belongs to where the worker is deployed.
 */
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";

import { sanitize, verifyClaim, type Outcome } from "../../convex/lib/browser/job";

/**
 * How long the browser itself may take to start. A cold machine has taken more than 20 seconds, so this is kept apart
 * from the job's own limit, which is the page's: a page that reads fine never goes to a person because Chrome was slow.
 */
const START_LIMIT_MS = 60_000;

export type WorkerReport = { outcome: Outcome; blocked: string[]; methods: string[]; cleanedUp: boolean };

const LABELS: Record<string, "title" | "issuer" | "publishedOn" | "deadline" | "eligibility" | "reference"> = {
  title: "title",
  opportunity: "title",
  issuer: "issuer",
  agency: "issuer",
  published: "publishedOn",
  "date published": "publishedOn",
  deadline: "deadline",
  "bids due": "deadline",
  "response deadline": "deadline",
  eligibility: "eligibility",
  reference: "reference",
  "solicitation number": "reference",
};

async function signInWall(page: Page): Promise<string | null> {
  if (await page.locator("input[type=password]").count()) return "The page asks for a sign-in. A person opens it with their own account.";
  const text = (await page.locator("body").innerText().catch(() => "")).toLowerCase();
  if (/verify you are human|captcha|access denied/.test(text)) return "The page put up an access check. A person opens it.";
  return null;
}

/** Labeled fields (dt/dd, th/td, or "Label: value" lines) read as text. Pure DOM reading, run in the page. */
async function readFields(page: Page): Promise<Record<string, string>> {
  return page.evaluate((labels) => {
    const out: Record<string, string> = {};
    const put = (label: string, value: string) => {
      const key = labels[label.trim().toLowerCase().replace(/:$/, "")];
      if (key && !out[key] && value.trim()) out[key] = value.trim();
    };
    document.querySelectorAll("dt").forEach((dt) => put(dt.textContent ?? "", (dt.nextElementSibling as HTMLElement | null)?.innerText ?? ""));
    document.querySelectorAll("tr").forEach((tr) => {
      const cells = tr.querySelectorAll("th,td");
      if (cells.length === 2) put(cells[0].textContent ?? "", (cells[1] as HTMLElement).innerText);
    });
    const h1 = document.querySelector("h1");
    if (h1 && !out.title) out.title = (h1 as HTMLElement).innerText;
    return out;
  }, LABELS);
}

export async function runJob(claim: string, secret: string, options: { now?: number; signal?: AbortSignal } = {}): Promise<WorkerReport> {
  const now = options.now ?? Date.now();
  const verified = await verifyClaim(claim, secret, now);
  if (!verified.ok) return { outcome: { kind: "failed", why: verified.why }, blocked: [], methods: [], cleanedUp: true };
  const job = verified.job;
  const blocked: string[] = [];
  const methods: string[] = [];
  let launching: Promise<Browser> | null = null;
  let context: BrowserContext | null = null;
  // A browser that is still starting when the job ends is waited for, then closed: none is left running.
  const cleanup = async (): Promise<boolean> => {
    const browser = await launching?.catch(() => null);
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
    return !browser?.isConnected();
  };
  const open = async (): Promise<Page> => {
    // BROWSER_EXECUTABLE points at the deployment's own browser build when it isn't the one Playwright bundles.
    const executablePath = process.env.BROWSER_EXECUTABLE?.trim();
    // Egress at the network layer, not only per request: the browser can resolve only the job's own hosts (a redirect
    // hop, which request interception doesn't see, fails to resolve), and makes no background calls of its own.
    const hosts = [...new Set(job.allowedOrigins.map((origin) => new URL(origin).hostname))];
    const args = [
      `--host-resolver-rules=MAP * ~NOTFOUND, ${hosts.map((h) => `EXCLUDE ${h}`).join(", ")}`,
      // Never through a proxy from the environment: a proxy resolves names itself, which would get around the rule above.
      "--no-proxy-server",
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-sync",
      "--no-first-run",
      "--disable-default-apps",
      "--disable-domain-reliability",
      "--metrics-recording-only",
      ...(executablePath ? ["--no-sandbox"] : []),
    ];
    launching = chromium.launch({ headless: true, args, timeout: START_LIMIT_MS, ...(executablePath ? { executablePath } : {}) });
    const browser = await launching;
    context = await browser.newContext({ acceptDownloads: false, serviceWorkers: "block", permissions: [], javaScriptEnabled: true });
    await context.route("**/*", async (route) => {
      const request = route.request();
      let origin = "";
      try {
        origin = new URL(request.url()).origin;
      } catch {
        // An unreadable address is never allowed.
      }
      if (!job.allowedOrigins.includes(origin)) {
        blocked.push(request.url());
        return route.abort("blockedbyclient");
      }
      methods.push(request.method());
      // Read-only: the worker never sends a form or any other write.
      if (request.method() !== "GET" && request.method() !== "HEAD") {
        blocked.push(`${request.method()} ${request.url()}`);
        return route.abort("blockedbyclient");
      }
      return route.continue();
    });
    const page = await context.newPage();
    // Every request the page makes, redirect hops included, is checked against the job's origins; an off-origin one is
    // recorded here (it has already failed to resolve).
    page.on("request", (request) => {
      try {
        if (!job.allowedOrigins.includes(new URL(request.url()).origin) && !blocked.includes(request.url())) blocked.push(request.url());
      } catch {
        blocked.push(request.url());
      }
    });
    return page;
  };
  const read = async (page: Page): Promise<Outcome> => {
    const retrievedAt = Date.now();
    try {
      const response = await page.goto(job.url, { timeout: job.timeoutMs, waitUntil: "domcontentloaded" });
      if (!response) return { kind: "handoff", sourceUrl: job.url, retrievedAt, why: "The page didn't load. A person checks it." };
      if (response.status() >= 400) return { kind: "handoff", sourceUrl: job.url, retrievedAt, why: `The page answered ${response.status()}. A person checks it.` };
    } catch (error) {
      const offsite = blocked.find((url) => !url.startsWith(job.allowedOrigins[0]));
      if (offsite) return { kind: "handoff", sourceUrl: job.url, retrievedAt, why: "The page sent the browser somewhere it isn't allowed to go. A person checks it." };
      const message = error instanceof Error ? error.message : String(error);
      return { kind: "handoff", sourceUrl: job.url, retrievedAt, why: /timeout/i.test(message) ? "The page took too long. A person checks it." : "The page couldn't be opened. A person checks it." };
    }
    const finalOrigin = new URL(page.url()).origin;
    if (!job.allowedOrigins.includes(finalOrigin)) return { kind: "handoff", sourceUrl: job.url, retrievedAt, why: "The page moved to another site. A person checks it." };
    const wall = await signInWall(page);
    if (wall) return { kind: "handoff", sourceUrl: page.url(), retrievedAt, why: wall };
    const fields = await readFields(page);
    const extracted = sanitize(fields);
    if (!extracted) return { kind: "handoff", sourceUrl: page.url(), retrievedAt, why: "The listing's title or issuer couldn't be read with confidence. A person checks it." };
    return { kind: "found", sourceUrl: page.url(), retrievedAt, extracted };
  };
  const failed = (error: unknown): Outcome => ({ kind: "failed", why: error instanceof Error ? error.message.slice(0, 200) : "The worker failed." });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let outcome: Outcome;
  let cleanedUp = false;
  try {
    const cancelled = new Promise<Outcome>((resolve) => {
      const stop = () => resolve({ kind: "failed", why: "Cancelled by a person." });
      if (options.signal?.aborted) stop();
      else options.signal?.addEventListener("abort", stop, { once: true });
    });
    const work = async (): Promise<Outcome> => {
      const page = await open();
      // The job's clock starts here, with a browser ready to read.
      const late = new Promise<Outcome>((resolve) => {
        timer = setTimeout(() => resolve({ kind: "handoff", sourceUrl: job.url, retrievedAt: Date.now(), why: "The job ran out of time. A person checks the page." }), job.timeoutMs + 5_000);
      });
      return Promise.race([read(page), late]);
    };
    outcome = await Promise.race([work().catch(failed), cancelled]);
  } finally {
    cleanedUp = await cleanup();
    if (timer) clearTimeout(timer);
  }
  return { outcome, blocked, methods, cleanedUp };
}
