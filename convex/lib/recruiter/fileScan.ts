/**
 * Checking an applicant file for malware before Selestial reads it (docs/recruiter/12-applicant-brief.md).
 *
 * The scanner is the company's own: a ClamAV service the operator runs (scripts/file-scanner), reached over
 * HTTPS with a shared token. Files go to it and nowhere else; it keeps nothing. Without FILE_SCAN_URL and
 * FILE_SCAN_TOKEN nothing is scanned and nothing says a file was.
 *
 * The contract: POST the file's bytes (application/octet-stream) with `Authorization: Bearer <token>`.
 * 200 with `{"clean": true, "engine": "ClamAV 1.4.2/27512"}` or `{"clean": false, "threats": ["Eicar-Signature"]}`.
 * Anything else is a failed check, and a file whose check failed is not read: it waits to be tried again.
 */

export type ScanOutcome = { state: "not_configured" } | { state: "clean"; engine: string } | { state: "infected"; threats: string[] } | { state: "failed"; why: string };
export type Scanner = (bytes: Uint8Array) => Promise<ScanOutcome>;

const TIMEOUT_MS = 60_000;

function config(): { url: string; token: string } | null {
  const url = process.env.FILE_SCAN_URL?.trim();
  const token = process.env.FILE_SCAN_TOKEN?.trim();
  return url && token ? { url, token } : null;
}

export function scannerConfigured(): boolean {
  return config() !== null;
}

/**
 * Whether this deployment requires a scanner verdict before a file is read (FILE_SCAN_REQUIRED=on). Off by default,
 * the decision recorded in docs/operations/09-file-intake.md; turn it on, with the scanner set, before unrestricted
 * public signup. Paths that honour it (Company Knowledge) refuse to read files rather than read them unscanned.
 */
export function scanRequired(): boolean {
  return process.env.FILE_SCAN_REQUIRED?.trim().toLowerCase() === "on";
}

/** What the scanner answered, read strictly: only an explicit verdict counts. */
export function parseVerdict(body: unknown): ScanOutcome {
  if (!body || typeof body !== "object") return { state: "failed", why: "The malware check gave no verdict." };
  const verdict = body as { clean?: unknown; engine?: unknown; threats?: unknown };
  if (verdict.clean === true) return { state: "clean", engine: typeof verdict.engine === "string" ? verdict.engine.slice(0, 80) : "ClamAV" };
  if (verdict.clean === false) {
    const threats = Array.isArray(verdict.threats) ? verdict.threats.filter((t): t is string => typeof t === "string").map((t) => t.slice(0, 120)).slice(0, 5) : [];
    return { state: "infected", threats: threats.length ? threats : ["unnamed"] };
  }
  return { state: "failed", why: "The malware check gave no verdict." };
}

async function scanWithService(bytes: Uint8Array, fetcher: typeof fetch = fetch): Promise<ScanOutcome> {
  const setup = config();
  if (!setup) return { state: "not_configured" };
  if (!setup.url.startsWith("https://")) return { state: "failed", why: "The malware check must be reached over HTTPS." };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetcher(setup.url, { method: "POST", headers: { Authorization: `Bearer ${setup.token}`, "Content-Type": "application/octet-stream" }, body: bytes.slice().buffer as ArrayBuffer, signal: controller.signal });
    if (!response.ok) return { state: "failed", why: response.status === 401 || response.status === 403 ? "The malware check refused Selestial's token." : `The malware check answered ${response.status}.` };
    return parseVerdict(await response.json().catch(() => null));
  } catch {
    return { state: "failed", why: "The malware check didn't answer." };
  } finally {
    clearTimeout(timer);
  }
}

let testScanner: Scanner | null = null;

/** Tests stand in for the scanning service; production always uses the configured one. */
export function setFileScannerForTests(scanner: Scanner | null) {
  testScanner = scanner;
}

export function fileScanner(): Scanner {
  return testScanner ?? ((bytes) => scanWithService(bytes));
}

export { scanWithService };
