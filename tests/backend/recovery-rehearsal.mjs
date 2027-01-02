#!/usr/bin/env node
/**
 * Recovery rehearsal on throwaway backends (docs/operations/05-recovery-runbook.md, "Rehearsal").
 *
 * Takes a snapshot of one self-hosted backend (with file storage), restores it into a second, empty one, and
 * then runs the runbook's own steps there, timing each one:
 *   1. set its sign-in to "none" and deploy the code;
 *   2. import the snapshot;
 *   3. lock down;
 *   4. verify;
 *   5. read the status;
 *   6. check /health.
 * It compares table counts between source and copy and checks that a stored file is still readable.
 * `release` is never run.
 *
 * Both backends must be on this machine (loopback). This is not a production restore: it proves the
 * procedure and the tools on the same code, and measures the mechanical part of the recovery time. The
 * recovery point of production depends on its backup schedule, which only the Convex dashboard shows.
 *
 *   SOURCE_URL, TARGET_URL     http://127.0.0.1:3210 and http://127.0.0.1:3310
 *   SOURCE_ADMIN_KEY, TARGET_ADMIN_KEY
 *   REHEARSAL_REPORT           optional path for the JSON record
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SOURCE = { url: process.env.SOURCE_URL ?? "", key: process.env.SOURCE_ADMIN_KEY ?? "" };
const TARGET = { url: process.env.TARGET_URL ?? "", key: process.env.TARGET_ADMIN_KEY ?? "" };

function loopback(url) {
  try {
    return ["127.0.0.1", "localhost", "::1"].includes(new URL(url).hostname);
  } catch {
    return false;
  }
}
for (const [name, backend] of [["SOURCE", SOURCE], ["TARGET", TARGET]]) {
  if (!loopback(backend.url) || !backend.key) throw new Error(`${name}_URL must be a backend on this machine, with ${name}_ADMIN_KEY.`);
}
if (SOURCE.url === TARGET.url) throw new Error("The copy must go into a different backend than the source.");

function convex(backend, args, { json = false } = {}) {
  const env = { ...process.env, CONVEX_SELF_HOSTED_URL: backend.url, CONVEX_SELF_HOSTED_ADMIN_KEY: backend.key, CONVEX_DEPLOY_KEY: "", CONVEX_DEPLOYMENT: "" };
  const result = spawnSync("npx", ["convex", ...args], { encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`convex ${args.slice(0, 2).join(" ")} failed: ${(result.stderr || result.stdout).trim().split("\n").slice(-3).join(" ")}`);
  return json ? JSON.parse(result.stdout) : result.stdout;
}
const run = (backend, fn, args = {}) => convex(backend, ["run", fn, JSON.stringify(args)], { json: true });

const steps = [];
async function timed(name, work) {
  const started = Date.now();
  const detail = await work();
  steps.push({ step: name, seconds: Math.round((Date.now() - started) / 100) / 10, detail: detail ?? null });
  console.log(`  ${String(steps.at(-1).seconds).padStart(6)}s  ${name}`);
  return detail;
}

const counts = (verified) => Object.fromEntries(verified.tables.map((row) => [row.table, row.rows]));

async function main() {
  const dir = mkdtempSync(join(tmpdir(), "rehearsal-"));
  const snapshot = join(dir, "snapshot.zip");
  console.log(`Recovery rehearsal: ${SOURCE.url} → ${TARGET.url}\n`);
  try {
    const before = await timed("source: verify (the counts to compare against)", () => run(SOURCE, "restoration:verify"));
    const file = await timed("source: store a marker file", () => run(SOURCE, "rehearsal:storeMarker", {}));
    const takenAt = Date.now();
    await timed("snapshot with file storage", () => {
      convex(SOURCE, ["export", "--include-file-storage", "--path", snapshot]);
      return { bytes: statSync(snapshot).size };
    });
    const restoreStarted = Date.now();
    // A new deployment refuses code until it has a sign-in setting. "none": nobody can sign in to the copy.
    await timed("copy: settings (sign-in none, no provider keys)", () => {
      convex(TARGET, ["env", "set", "CLERK_JWT_ISSUER_DOMAIN", "none"]);
    });
    await timed("copy: deploy the same code", () => {
      // Without its codegen, which writes every file into convex/_generated/api.d.ts, more than TypeScript can hold (convex/generatedApi.test.ts).
      convex(TARGET, ["deploy", "--yes", "--codegen", "disable", "--typecheck", "disable"]);
    });
    await timed("copy: import the snapshot (replace all)", () => {
      convex(TARGET, ["import", "--replace-all", "--yes", snapshot]);
    });
    const lockdown = await timed("copy: lock down (suspend sending, pause agents)", () => {
      let page = run(TARGET, "restoration:lockDown", { reason: "Recovery rehearsal" });
      let locked = page.locked;
      while (!page.done) {
        page = run(TARGET, "restoration:lockDown", { reason: "Recovery rehearsal", lockdownId: page.lockdownId, cursor: page.cursor });
        locked += page.locked;
      }
      return { lockdownId: page.lockdownId, locked };
    });
    const after = await timed("copy: verify", () => run(TARGET, "restoration:verify"));
    const status = await timed("copy: status", () => run(TARGET, "restoration:status"));
    const marker = await timed("copy: the marker file is readable and unchanged", () => run(TARGET, "rehearsal:readMarker", { storageId: file.storageId }));
    const health = await timed("copy: /health answers for itself", async () => {
      const site = TARGET.url.replace(/:(\d+)\b/, (_, port) => `:${Number(port) + 1}`);
      const response = await fetch(`${site}/health`);
      return { status: response.status, body: await response.json() };
    });
    const restoreSeconds = Math.round((Date.now() - restoreStarted) / 1000);

    const source = counts(before);
    const copy = counts(after);
    // The source goes on working while it is counted, so a table can differ because the source moved on before the snapshot.
    // Those are counted there again: what came back has to lie between the two counts.
    const different = Object.keys(source).filter((table) => source[table] !== copy[table]);
    const moved = {};
    for (const table of different) {
      const now = run(SOURCE, "restoration:verifyTable", { table }).rows;
      if (copy[table] >= Math.min(source[table], now) && copy[table] <= Math.max(source[table], now)) moved[table] = { counted: source[table], inTheCopy: copy[table], countedAgain: now };
    }
    const mismatched = different.filter((table) => !moved[table]);
    const companies = after.companies;
    const problems = [
      ...mismatched.map((table) => `${table}: ${source[table]} in the source, ${copy[table]} in the copy`),
      ...(lockdown.locked === companies ? [] : [`lock-down covered ${lockdown.locked} of ${companies} companies`]),
      ...(marker.matches ? [] : ["the marker file did not come back intact"]),
      ...after.problems.map((line) => `verify: ${line}`),
    ];
    const report = {
      ranAt: new Date(takenAt).toISOString(),
      source: SOURCE.url,
      target: TARGET.url,
      recoveryPoint: "The snapshot was taken at the moment above; nothing written after it is in the copy. Production's real recovery point is the age of its newest backup.",
      mechanicalRestoreSeconds: restoreSeconds,
      companies,
      tablesCompared: Object.keys(source).length,
      mismatched,
      moved,
      lockdown,
      status,
      health,
      problems,
      steps,
    };
    if (process.env.REHEARSAL_REPORT) writeFileSync(process.env.REHEARSAL_REPORT, JSON.stringify(report, null, 2));
    console.log(`\nMechanical restore (deploy → import → lock down → verify → status → health): ${restoreSeconds}s`);
    console.log(`${companies} companies, ${Object.keys(source).length} tables compared, ${mismatched.length} mismatched, ${lockdown.locked} locked down.`);
    for (const [table, row] of Object.entries(moved)) console.log(`  ${table} grew in the source while it was counted: ${row.counted}, then ${row.countedAgain}; ${row.inTheCopy} in the copy.`);
    console.log(problems.length ? `Problems:\n  - ${problems.join("\n  - ")}` : "No problems.");
    process.exitCode = problems.length ? 1 : 0;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

await main();
