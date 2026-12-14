/**
 * Splits the test files across CI's parallel test jobs by how long each took, not by count
 * (vitest.config.ts uses this as its sharding rule; docs/foundation/10-delivery-pipeline.md).
 *
 * Vitest's own `--shard` deals files out by hash, so one job can draw several of the slowest files. This gives
 * each file a weight (its recorded duration plus a fixed start-up cost every file pays) and hands the heaviest
 * file to the lightest job, in a fixed order, so every job computes the same split on its own and each file
 * runs in exactly one job. A file with no recorded time is weighed at the median, so new tests still run.
 *
 * Record fresh times after the suite changes a lot:
 *   npx vitest run --reporter=json --outputFile=/tmp/vitest.json && node scripts/test-shards.mjs record /tmp/vitest.json
 */
import { readFileSync, writeFileSync } from "node:fs";

/** Every file pays roughly this to start (transform, imports, environment), measured December 14, 2026. */
export const START_UP_MS = 600;

export const TIMINGS_FILE = "tests/shard-timings.json";

/**
 * Reads recorded times ({ "path": ms }); none on any problem, so sharding never fails because of them.
 * @returns {Record<string, number>}
 */
export function readTimings(file = TIMINGS_FILE) {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" && parsed.files && typeof parsed.files === "object" ? parsed.files : {};
  } catch {
    return {};
  }
}

/**
 * Assigns `files` (relative paths) to `count` shards. Returns an array of `count` arrays. Pure and deterministic:
 * the same files and times always give the same split.
 *
 * @param {string[]} files
 * @param {Record<string, number>} timings
 * @param {number} count
 * @returns {string[][]}
 */
export function balance(files, timings, count) {
  if (!Number.isInteger(count) || count < 1) throw new Error(`Shard count must be a positive integer, not ${count}.`);
  const known = Object.values(timings ?? {}).filter((ms) => Number.isFinite(ms) && ms >= 0).sort((a, b) => a - b);
  const median = known.length ? known[Math.floor(known.length / 2)] : 1_000;
  const weighed = [...new Set(files)]
    .map((file) => {
      const ms = timings?.[file];
      return { file, weight: (Number.isFinite(ms) && ms >= 0 ? ms : median) + START_UP_MS };
    })
    .sort((a, b) => b.weight - a.weight || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  /** @type {{ files: string[]; load: number }[]} */
  const shards = Array.from({ length: count }, () => ({ files: [], load: 0 }));
  for (const { file, weight } of weighed) {
    let target = shards[0];
    for (const shard of shards) if (shard.load < target.load) target = shard;
    target.files.push(file);
    target.load += weight;
  }
  return shards.map((shard) => shard.files);
}

/** The expected load of each shard, in milliseconds (for the CI summary and tests). */
export function loads(shards, timings) {
  const known = Object.values(timings ?? {}).sort((a, b) => a - b);
  const median = known.length ? known[Math.floor(known.length / 2)] : 1_000;
  return shards.map((files) => files.reduce((sum, file) => sum + (timings?.[file] ?? median) + START_UP_MS, 0));
}

/** Turns a Vitest JSON report into { path: ms } relative to `root`. */
export function timingsFromReport(report, root) {
  const files = {};
  for (const result of report?.testResults ?? []) {
    const path = String(result.name ?? "").replace(`${root.replace(/\/$/, "")}/`, "");
    const ms = Number(result.endTime) - Number(result.startTime);
    if (path && Number.isFinite(ms) && ms >= 0) files[path] = Math.round(ms);
  }
  return Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)));
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const [command, ...inputs] = process.argv.slice(2);
  if (command !== "record" || inputs.length === 0) {
    console.error("Usage: node scripts/test-shards.mjs record <vitest-json-report>... (one per shard, from CI's test-timings artifacts)");
    process.exit(2);
  }
  const merged = Object.assign({}, ...inputs.map((input) => timingsFromReport(JSON.parse(readFileSync(input, "utf8")), process.cwd())));
  const files = Object.fromEntries(Object.entries(merged).sort(([a], [b]) => (a < b ? -1 : 1)));
  writeFileSync(TIMINGS_FILE, `${JSON.stringify({ recorded: new Date().toISOString().slice(0, 10), note: "Per-file test durations in ms, for balancing CI's test shards (scripts/test-shards.mjs).", files }, null, 1)}\n`);
  console.log(`Recorded ${Object.keys(files).length} file times in ${TIMINGS_FILE}.`);
}
