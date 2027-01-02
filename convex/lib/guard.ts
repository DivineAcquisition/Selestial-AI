const RAW = new Set(["query", "mutation", "action", "httpAction"]);

export type GuardFile = { path: string; source: string };

/** Every public function must be registered through convex/lib/builders.ts. Internal functions are not public. */
export function guardViolations(files: GuardFile[]): string[] {
  const violations: string[] = [];
  for (const file of files) {
    if (file.path.endsWith(".test.ts")) continue;
    if (file.path.includes("/_generated/")) continue;
    // The builders register functions; this file only names the words it looks for.
    if (file.path.endsWith("lib/builders.ts") || file.path.endsWith("lib/guard.ts")) continue;
    const imports = file.source.matchAll(/import\s*\{([^}]+)\}\s*from\s*["'][^"']*_generated\/server["']/g);
    for (const match of imports) {
      for (const specifier of match[1].split(",")) {
        const imported = specifier.replace(/^\s*type\s+/, "").split(/\s+as\s+/)[0]?.trim();
        if (imported && RAW.has(imported)) violations.push(`${file.path} imports ${imported} from the generated server`);
      }
    }
    for (const match of file.source.matchAll(/import\s*\*\s*as\s+\w+\s*from\s*["'][^"']*_generated\/server["']/g)) {
      violations.push(`${file.path} imports everything from the generated server (${match[0]})`);
    }
    for (const match of file.source.matchAll(/export\s+(?:const|let|var)\s+\w+\s*=\s*(query|mutation|action|httpAction)\s*\(/g)) {
      violations.push(`${file.path} exports a plain ${match[1]}`);
    }
    for (const match of file.source.matchAll(/(queryGeneric|mutationGeneric|actionGeneric|httpActionGeneric)\b/g)) {
      violations.push(`${file.path} uses ${match[1]}`);
    }
  }
  return violations;
}

/**
 * The files that may register a `publicQuery`: a read with no sign-in at all. Each one is reviewed to
 * return only public-suitable fields. A new file needs a reason to be added here.
 */
export const PUBLIC_QUERY_FILES = [
  "convex/trust.ts",
  // A published booking page: only what the page shows every visitor (docs/booking/00-architecture.md).
  "convex/bookingPublic.ts",
  // The unsubscribe page for a notification: only the category name and company the signed token names.
  "convex/notifications.ts",
  // The unsubscribe page for a Growth email: only whether email to the address the signed token names is already off.
  "convex/growthUnsubscribe.ts",
  // A company's published texting pages (privacy, texting terms, sign-up): only the page's own words and the company's public name.
  "convex/textingPublic.ts",
  // A company's public application pages: its public name and brand, and the roles it opened to anyone, as the Owner wrote them.
  "convex/applyPublic.ts",
  // Founding Access: the shared enrollment window and aggregate counts only, never a company or person.
  "convex/founding.ts",
  // The Recruiter landing page's counter: how many free places there are and how many are used. Never a company or person.
  "convex/recruiterOffer.ts",
  // A Founding Partner invitation page: only for a valid signed link, the invited person's first name, the company named on
  // the invitation, a hint of the address, the terms and the state. Never the full address, the company record or staff.
  "convex/foundingPartners.ts",
  // A demo booking's confirmation page: only for a valid link key, only that booking's appointment, links,
  // call-preparation answer and Recruiter offer state. Never the attendee's name or email.
  "convex/demoBookings.ts",
  // The documentation: which pages are published and the help guides' published words. No company, no staff name, no draft.
  "convex/docs.ts",
  // The opt-out page for a Prospector email: only the sending company's public name and whether it's done, for a valid thread key.
  "convex/prospectorOptOut.ts",
  // The signup screen's Terms checkbox: the current Terms' document id, title and effective date only, the same for everyone.
  "convex/agreements.ts",
  // The pricing page: which plans are shown and how, and only the prices a prospective customer may see (never Expand's internal price).
  "convex/subscriptions.ts",
  // The mobile app's build check: the sign-in issuers this backend accepts and its kind (standard, sandbox, demo). No company or person.
  "convex/mobilePublic.ts",
] as const;

/** A `publicQuery` anywhere except the reviewed files is a violation. */
export function publicQueryViolations(files: GuardFile[]): string[] {
  const violations: string[] = [];
  for (const file of files) {
    if (file.path.endsWith(".test.ts") || file.path.includes("/_generated/")) continue;
    if (file.path.endsWith("lib/builders.ts") || file.path.endsWith("lib/guard.ts")) continue;
    if (!/\bpublicQuery\s*\(/.test(file.source)) continue;
    const normalized = file.path.replace(/\\/g, "/");
    if (!PUBLIC_QUERY_FILES.some((allowed) => normalized.endsWith(allowed))) violations.push(`${file.path} registers a publicQuery but is not in PUBLIC_QUERY_FILES`);
  }
  return violations;
}

/** The trust change log is append-only too: convex/lib/trust/changes.ts inserts, nothing changes a row. */
export function trustChangeLogViolations(files: GuardFile[]): string[] {
  const violations: string[] = [];
  for (const file of files) {
    if (file.path.endsWith(".test.ts") || file.path.includes("/_generated/")) continue;
    const writer = file.path.replace(/\\/g, "/").endsWith("lib/trust/changes.ts");
    if (!writer && /insert\(\s*["']trustChanges["']/.test(file.source)) violations.push(`${file.path} writes to the trust change log directly; use logTrustChange`);
    if (writer && /\.(patch|replace|delete)\(/.test(file.source)) violations.push(`${file.path} changes or removes a trust change`);
  }
  return violations;
}

/** The event log is append-only: one place inserts, nothing changes or removes a row. */
export function eventLogViolations(files: GuardFile[]): string[] {
  const violations: string[] = [];
  for (const file of files) {
    if (file.path.endsWith(".test.ts") || file.path.includes("/_generated/")) continue;
    if (!file.path.endsWith("lib/events.ts") && /insert\(\s*["']events["']/.test(file.source)) {
      violations.push(`${file.path} writes to the event log directly; use recordEvent`);
    }
    if (file.path.endsWith("lib/events.ts") && /\.(patch|replace|delete)\(/.test(file.source)) {
      violations.push(`${file.path} changes or removes an event`);
    }
    if (/Doc<"events">[^;\n]*\n?[^;\n]*\.(patch|replace|delete)\(/.test(file.source)) {
      violations.push(`${file.path} changes or removes an event`);
    }
  }
  return violations;
}

/**
 * Staff-only support tables (convex/lib/support/requestSchema.ts): Selestial's notes on a request and the inbox of
 * unverified mail. Only the staff desk, the support mail worker and the data-rights plans may name them, so no
 * company function, export, email or prompt can read them by accident.
 */
const STAFF_ONLY_TABLES = /["'](supportNotes|supportInbox)["']/;
const STAFF_ONLY_READERS = ["convex/lib/branches/rules.ts", "convex/supportDesk.ts", "convex/supportMail.ts", "convex/lib/support/inbound.ts", "convex/lib/support/requestSchema.ts", "convex/lib/trust/companyDeletion.ts", "convex/lib/trust/exportTables.ts"];

/** What the email support agent checked and drafted: only its own worker and the desk's view of a request read it. */
const DRAFT_TABLE = /["']supportEmailTurns["']/;
const DRAFT_READERS = ["convex/lib/branches/rules.ts", "convex/supportEmailAgent.ts", "convex/lib/support/emailCase.ts", "convex/lib/support/emailSchema.ts", "convex/lib/trust/companyDeletion.ts", "convex/lib/trust/exportTables.ts"];

export function staffOnlyTableViolations(files: GuardFile[]): string[] {
  const violations: string[] = [];
  for (const file of files) {
    const path = file.path.replace(/\\/g, "/");
    if (path.endsWith(".test.ts") || path.includes("/_generated/")) continue;
    if (DRAFT_TABLE.test(file.source) && !DRAFT_READERS.some((allowed) => path.endsWith(allowed))) violations.push(`${file.path} names the email agent's drafts`);
    if (STAFF_ONLY_READERS.some((allowed) => path.endsWith(allowed))) continue;
    if (STAFF_ONLY_TABLES.test(file.source)) violations.push(`${file.path} names a staff-only support table`);
  }
  return violations;
}

/**
 * A stored file has no owner of its own, so a file id a caller sends could be any company's file (platform review
 * P3-022, P4-034; `migration.addFile` until December 2026). A public function may read, address or delete a file by
 * an id from its arguments only after `freshUpload` (just uploaded, kept by no record) or file intake has taken it.
 * Internal functions are exempt: they are handed ids the backend stored itself.
 */
const RAW_FILE_USE = /ctx\.(db\.system\.get|storage\.(delete|getUrl|get))\(\s*args\.(\w+)/g;

export function rawUploadViolations(files: GuardFile[]): string[] {
  const violations: string[] = [];
  for (const file of files) {
    const path = file.path.replace(/\\/g, "/");
    if (path.endsWith(".test.ts") || path.includes("/_generated/") || path.endsWith("lib/builders.ts") || path.endsWith("lib/guard.ts")) continue;
    const starts = [...file.source.matchAll(/^export const (\w+) = (\w+)\(/gm)];
    starts.forEach((start, i) => {
      const builder = start[2];
      if (builder.startsWith("internal")) return;
      const body = file.source.slice(start.index, starts[i + 1]?.index ?? file.source.length);
      for (const use of body.matchAll(RAW_FILE_USE)) {
        const before = body.slice(0, use.index);
        const taken = new RegExp(`(freshUpload|requireAdmitted|admitFile)\\(\\s*ctx\\s*,\\s*(\\{[^}]*)?args\\.${use[3]}\\b`).test(before);
        if (!taken) violations.push(`${file.path}: ${start[1]} uses args.${use[3]} as a file before freshUpload or intake took it`);
      }
    });
  }
  return violations;
}
