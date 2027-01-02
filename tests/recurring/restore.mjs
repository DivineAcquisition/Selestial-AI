#!/usr/bin/env node
/**
 * Recurring out of a backup (docs/recurring/09-runbook.md, "After a restore"). Two throwaway backends on this machine; Docker needed.
 *
 *   node tests/recurring/restore.mjs        CLIENTS=750 by default. REPORT=<file> keeps the numbers
 *
 * A made-up company works for a while in the first. A backup of it goes into the second, empty one, which is locked down, has
 * charging stopped and is verified. Every row of Recurring's list must be there as it was, and be the same when it is made
 * again from the plans, and work must go on: a plan paused, the daily booking run, nothing booked twice.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { build } from "esbuild";

import { deploy, patiently, pause, root, signedIn, start, stop } from "./backend.mjs";
import { bare } from "./targets.mjs";

const CLIENTS = Number(process.env.CLIENTS ?? 750);
const began = Date.now();
const report = { at: new Date().toISOString(), commit: process.env.COMMIT ?? null, environment: "two throwaway Convex backends on one machine", clients: CLIENTS, steps: [], failures: [] };
const step = async (name, work) => {
  const from = Date.now();
  const detail = await work();
  const seconds = Math.round((Date.now() - from) / 100) / 10;
  report.steps.push({ name, seconds, detail: detail ?? null });
  console.log(`[${String(Math.round((Date.now() - began) / 1000)).padStart(4)} s] ${name}: ${seconds} s${detail ? ` ${JSON.stringify(detail).slice(0, 200)}` : ""}`);
  return detail;
};
const must = (what, ok, detail = "") => {
  console.log(`${ok ? "ok    " : "FAILED"} ${what}${detail === "" ? "" : ` (${detail})`}`);
  if (!ok) report.failures.push(`${what}: ${detail}`);
};
const convex = (backend, ...args) => execFileSync("npx", ["convex", ...args], { cwd: root, env: { ...bare(), CONVEX_SELF_HOSTED_URL: backend.url, CONVEX_SELF_HOSTED_ADMIN_KEY: backend.key }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
const today = (ahead = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date(Date.now() + ahead * 86_400_000));
const pages = async (admin, name, args = {}) => {
  const out = [];
  for (let cursor = null, done = false; !done; ) {
    const page = await admin.query(name, { ...args, cursor });
    out.push(page);
    ({ cursor, done } = page);
  }
  return out;
};
const rowsOf = async (admin) => (await pages(admin, "recurringLoad:rows")).flatMap((page) => page.rows).sort((a, b) => a.ref.localeCompare(b.ref));
const countOf = async (admin, table) => (await pages(admin, "recurringLoad:count", { table })).reduce((sum, page) => sum + page.count, 0);
const settled = async (admin) => {
  for (let same = 0; same < 3; ) {
    await pause(700);
    same = (await countOf(admin, "recurringDirty")) === 0 ? same + 1 : 0;
  }
};
const TABLES = ["customers", "servicePlans", "jobs", "invoices", "recurringPlanIndex", "recurringIssues"];

const backends = [];
const dir = mkdtempSync(path.join(tmpdir(), "recurring-restore-"));
let code = 0;
try {
  const [a, b] = await step("two empty backends", async () => void backends.push(await start("selestial-recurring-from", 3410), await start("selestial-recurring-to", 3510))).then(() => backends);
  await step("this checkout on the first", () => deploy(a));
  const [admin, owner] = [signedIn(a, null), signedIn(a, "owner_restore")];
  let companyId;
  await step("a company at work", async () => {
    const out = await build({ stdin: { contents: 'export { blankSpec } from "./convex/lib/services/spec"', resolveDir: root, loader: "ts" }, bundle: true, write: false, platform: "node", format: "esm", logLevel: "error" });
    const { blankSpec } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString("base64")}`);
    const spec = { ...blankSpec("residential"), name: "Standard clean", summary: "A full clean.", included: [{ id: "counters", label: "Wipe kitchen counters", section: "Kitchen", requiresPhoto: false }], pricing: { method: "fixed", amountCents: 14_000, laborMinutes: 120 } };
    companyId = await patiently(async () => owner.mutation("companies:create", { acceptTerms: (await owner.query("agreements:currentTerms", {})).documentId, name: "Restore Cleaning", timezone: "America/Chicago" }));
    const { serviceId } = await owner.mutation("services:startDraft", { companyId, category: spec.category, spec, origin: "manual" });
    const notice = { required: false, note: "" };
    const { changeId } = await owner.mutation("services:submit", { companyId, serviceId, expectedRevision: 1, reason: "Launch", customerNotice: notice, contractReview: notice });
    await owner.mutation("services:approve", { companyId, changeId, hash: (await owner.query("services:change", { companyId, changeId })).hash, publish: true });
    const made = await owner.mutation("clients:create", { companyId, type: "person", name: "Template Client", kind: "home", contact: { name: "Template Client", phone: "512-555-0100", email: "client@example.com" }, property: { address: { line1: "1 Load Test Ave", city: "Austin", region: "TX", postalCode: "78701" }, kind: "home" }, addAnyway: true });
    const propertyId = (await owner.query("clients:profile", { companyId, customerId: made.customerId })).properties[0].id;
    const { planId } = await owner.mutation("servicePlans:create", { companyId, customerId: made.customerId, propertyId, serviceId, kind: "recurring", cadence: "every_7_days", startsOn: today(1), startTime: "10:00", arrivalWindowMinutes: 30, quoteInput: {}, scopeNote: "", start: true });
    await owner.mutation("finance:createInvoice", { companyId, jobId: await admin.mutation("recurringLoad:finishFirst", { planId }) });
    await admin.mutation("recurringLoad:cleaners", { companyId, offset: 0, count: 75 });
    for (let offset = 0; offset < CLIENTS; offset += 25) await patiently(() => admin.mutation("recurringLoad:clients", { companyId, offset, count: Math.min(25, CLIENTS - offset), today: today() }));
    await owner.mutation("recurring:prepare", { companyId });
    while ((await owner.query("recurring:access", { companyId })).list !== "ready") await pause(500);
    await settled(admin);
  });
  const before = { rows: await rowsOf(admin), counts: Object.fromEntries(await Promise.all(TABLES.map(async (table) => [table, await countOf(admin, table)]))), overview: await owner.query("recurring:overview", { companyId, asOf: 0 }) };
  const file = path.join(dir, "backup.zip");
  await step("a backup", () => { convex(a, "export", "--path", file); return { megabytes: Math.round(statSync(file).size / 1e5) / 10 }; });
  // After the backup, so it must not come back: one more client.
  await owner.mutation("clients:create", { companyId, type: "person", name: "After The Backup", kind: "home", contact: { name: "After The Backup", phone: "512-555-0101" }, property: { address: { line1: "2 Load Test Ave", city: "Austin", region: "TX", postalCode: "78701" }, kind: "home" }, addAnyway: true });

  const restoring = Date.now();
  await step("this checkout on the second", () => deploy(b));
  await step("the backup into it", () => void convex(b, "import", "--replace-all", "--yes", file));
  const copy = signedIn(b, null);
  await step("lock down", async () => { const page = await copy.mutation("restoration:lockDown", { reason: "Recurring restore drill" }); return { locked: page.locked, done: page.done }; });
  await step("stop charging", () => copy.mutation("recurringRecovery:stopCharging", { reason: "Recurring restore drill" }));
  const verified = await step("verify", async () => { const found = await copy.action("restoration:verify", {}); return { companies: found.companies, problems: found.problems }; });
  report.restoreSeconds = Math.round((Date.now() - restoring) / 1000);
  must("nothing refers to a company that isn't there", verified.problems.length === 0, verified.problems.join("; "));
  const there = signedIn(b, "owner_restore");
  const counts = Object.fromEntries(await Promise.all(TABLES.map(async (table) => [table, await countOf(copy, table)])));
  must("every record is back, and nothing from after the backup", JSON.stringify(counts) === JSON.stringify(before.counts), JSON.stringify(counts));
  const same = (rows) => rows.length === before.rows.length && rows.every((row, i) => JSON.stringify(row) === JSON.stringify(before.rows[i]));
  must("every line of the list is as it was", same(await rowsOf(copy)), `${before.rows.length} lines`);
  await step("the list made again from the plans", async () => {
    // Every line is blotted first, so lines that weren't made again can't pass for ones that were.
    const blotted = (await pages(copy, "recurringLoad:rows")).length && (await copy.mutation("recurringLoad:blot", { companyId }));
    await copy.mutation("recurringSweep:startRebuild", { companyId });
    while ((await there.query("recurring:access", { companyId })).list !== "ready") await pause(300);
    await settled(copy);
    return { blotted };
  });
  const again = await rowsOf(copy);
  const changed = again.filter((row, i) => JSON.stringify(row) !== JSON.stringify(before.rows[i])).length;
  must("made again, it is the same list", same(again), `${changed} lines differ`);
  await step("the daily booking, twice", async () => {
    await Promise.all([copy.mutation("servicePlans:bookAll", {}), copy.mutation("servicePlans:bookAll", {})]);
    await pause(4_000);
    await settled(copy);
  });
  const doubled = (await pages(copy, "recurringLoad:doubles", { companyId })).reduce((sum, page) => sum + page.found, 0);
  must("nothing is booked twice", doubled === 0, `${doubled} doubled`);
  // Locking down stops what the company sends, not who may look. Charging is off until the bank's list has been read.
  const collect = (await there.query("recurringControls:list", { companyId })).rows.find((row) => row.control === "collect");
  const early = await there.mutation("recurringControls:set", { companyId, control: "collect", on: true, reason: "In a hurry" }).then(() => null, (error) => error.data?.message ?? null);
  must("charging is off, and can't be switched on before the bank was read", collect?.on === false && Boolean(early), early ?? "it was switched on");
  must("a restore is ready well inside the hour the brief allows", report.restoreSeconds < 3_600, `${report.restoreSeconds} s`);
} catch (error) {
  code = 1;
  report.failures.push(String(error.stderr || error.stack || error).slice(-1_500));
  console.error(String(error.stderr || error.stack || error).slice(-2_500));
} finally {
  for (const backend of backends) if (!process.env.KEEP) stop(backend);
  rmSync(dir, { recursive: true, force: true });
}
report.seconds = Math.round((Date.now() - began) / 1000);
if (process.env.REPORT) writeFileSync(path.resolve(process.env.REPORT), `${JSON.stringify(report, null, 2)}\n`);
console.log(report.failures.length ? `${report.failures.length} FAILED` : "all of it held");
process.exitCode = code || (report.failures.length ? 1 : 0);
