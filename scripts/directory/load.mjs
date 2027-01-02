/**
 * Fills Prospector's business directory from Overture Maps (docs/prospector/08-five-views.md).
 *
 *   npm ci --prefix scripts/directory
 *   node scripts/directory/load.mjs plan                        # which areas are wanted, and what is loaded
 *   node scripts/directory/load.mjs load [--release 2026-12-16.0] [--again]
 *   node scripts/directory/load.mjs sample --box west,south,east,north [--out file.json]   # reads, writes nowhere but the file
 *
 * It needs, in the environment and never on the command line, DIRECTORY_CONVEX_URL and DIRECTORY_CONVEX_DEPLOY_KEY. A
 * production key is refused unless the run also names that deployment: `--production <name>`.
 *
 * Only areas a company with the directory switched on works in are loaded, and one already on this release is skipped. A run
 * that stops part way leaves every finished area readable; run it again and it goes on from there.
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { deploymentFromKey } from "../convex-address.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const CHUNK = 200;
/** Areas read at a time, so a national run never holds the country in memory. */
const AT_ONCE = 60;

/** The backend this run may write to, or why it may not. Decided from the key, the address and the command alone. */
export function destination(env, production) {
  const key = (env.DIRECTORY_CONVEX_DEPLOY_KEY ?? "").trim();
  const url = (env.DIRECTORY_CONVEX_URL ?? "").trim().replace(/\/+$/, "");
  if (!key || !url) return { refused: "Set DIRECTORY_CONVEX_URL and DIRECTORY_CONVEX_DEPLOY_KEY." };
  const name = deploymentFromKey(key);
  if (!name || url !== `https://${name}.convex.cloud`) return { refused: "The address and the key are for different backends." };
  if (!key.startsWith("dev:") && production !== name) return { refused: `That isn't a development key. To load a live backend on purpose, add: --production ${name}` };
  return { key, url, name };
}

/** The app's own rules, built from the files the backend runs, so a row is judged the same in both places. */
export async function rules() {
  const { build } = await import("esbuild");
  const out = await build({
    stdin: { contents: 'export * from "./convex/lib/directory/overture"; export * from "./convex/lib/directory/cells"; export { locateZip } from "./convex/lib/geocode";', resolveDir: root, loader: "ts" },
    bundle: true, write: false, format: "esm", platform: "node", logLevel: "error",
  });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString("base64")}`);
}

/** Judges records as they are read: the kept ones by loading area, and how many were left out for each reason. */
export function sorter({ placeOf, loadAreaOf }, wanted) {
  const byArea = new Map([...wanted].map((key) => [key, []]));
  const rejected = {};
  let received = 0;
  return {
    byArea,
    rejected,
    get received() {
      return received;
    },
    take(records) {
      for (const record of records) {
        // A file's part covers more than was asked for. What is outside isn't this run's to count.
        const area = byArea.get(loadAreaOf(record.bbox?.ymin ?? NaN, record.bbox?.xmin ?? NaN));
        if (!area) continue;
        received += 1;
        const answer = placeOf(record);
        if (answer.ok) area.push(answer.place);
        else rejected[answer.why] = (rejected[answer.why] ?? 0) + 1;
      }
    },
  };
}

const tally = (values) => values.reduce((counts, value) => ({ ...counts, [value]: (counts[value] ?? 0) + 1 }), {});

/** Writes one run. `io` is the backend: wanted, start, put, finishArea, finish. */
export async function load({ io, files, release, lib, again = false, log = () => {} }) {
  const areas = (await io.wanted()).filter((area) => again || area.release !== release);
  const zips = [];
  const boxes = new Map();
  for (const area of areas) {
    if (area.box) boxes.set(area.key, area.box);
    else if (area.key.startsWith("z:")) {
      // A ZIP code is loaded with the squares around its middle: about ten miles each way.
      const middle = await lib.locateZip(area.key.slice(2)).catch(() => null);
      if (!middle) {
        log(`${area.key}: the Census couldn't place this ZIP code, so it is left for the next run.`);
        continue;
      }
      zips.push(area.key);
      for (const y of [-0.1, 0, 0.1]) for (const x of [-0.1, 0, 0.1]) {
        const key = lib.loadAreaOf(middle.lat + y, middle.lng + x);
        boxes.set(key, lib.boxOf(key));
      }
    }
  }
  if (!boxes.size) return { areas: 0, received: 0, kept: 0, rejected: {} };
  const loadId = await io.start(release);
  const total = { areas: 0, received: 0, kept: 0, rejected: {} };
  const inZip = new Map(zips.map((key) => [key.slice(2), []]));
  try {
    const keys = [...boxes.keys()];
    for (let i = 0; i < keys.length; i += AT_ONCE) {
      const batch = keys.slice(i, i + AT_ONCE);
      const sorted = sorter(lib, batch);
      for await (const records of lib.recordsIn(files, batch.map((key) => boxes.get(key)))) sorted.take(records);
      total.received += sorted.received;
      for (const [why, n] of Object.entries(sorted.rejected)) total.rejected[why] = (total.rejected[why] ?? 0) + n;
      for (const [key, found] of sorted.byArea) {
        const { places, repeats } = lib.withoutRepeats(found);
        if (repeats) total.rejected.duplicate = (total.rejected.duplicate ?? 0) + repeats;
        for (let at = 0; at < places.length; at += CHUNK) await io.put(loadId, places.slice(at, at + CHUNK));
        await io.finishArea(loadId, key, tally(places.map((place) => place.segment)), [...new Set(places.map((place) => place.region))]);
        for (const place of places) inZip.get(place.postalCode)?.push(place);
        total.kept += places.length;
        total.areas += 1;
      }
      log(`${total.areas} of ${keys.length} areas, ${total.kept.toLocaleString()} businesses`);
    }
    for (const [zip, places] of inZip) await io.finishArea(loadId, `z:${zip}`, tally(places.map((place) => place.segment)), [...new Set(places.map((place) => place.region))]);
    await io.finish(loadId, total);
  } catch (error) {
    await io.finish(loadId, total, String(error?.message ?? error)).catch(() => {});
    throw error;
  }
  return total;
}

async function backend({ key, url }) {
  const { ConvexHttpClient } = await import("convex/browser");
  const { makeFunctionReference } = await import("convex/server");
  const client = new ConvexHttpClient(url, { logger: false });
  client.setAdminAuth(key);
  // Each write puts the same rows in the same places, so one that may have arrived is safe to send again.
  const call = async (kind, name, args) => {
    for (let i = 0; ; i += 1) {
      try {
        return await client[kind](makeFunctionReference(`directory:${name}`), args);
      } catch (error) {
        if (i >= 4 || !/fetch failed|socket|ECONN|50\d|TooManyRequests/i.test(String(error?.message))) throw error;
        await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** i));
      }
    }
  };
  return {
    wanted: async () => {
      const areas = new Map();
      let cursor = null;
      do {
        const page = await call("query", "wanted", { cursor });
        for (const area of page.areas) areas.set(area.key, area);
        cursor = page.cursor;
      } while (cursor);
      return [...areas.values()];
    },
    start: (release) => call("mutation", "startLoad", { release }),
    put: (loadId, places) => call("mutation", "putPlaces", { loadId, places }),
    finishArea: (loadId, key, counts, regions) => call("mutation", "finishArea", { loadId, key, counts, regions }),
    finish: (loadId, { received, kept, rejected }, problem) => call("mutation", "finishLoad", { loadId, received, kept, rejected, ...(problem ? { problem } : {}) }),
  };
}

async function main(argv) {
  const [command] = argv;
  const option = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  if (!["plan", "load", "sample"].includes(command)) throw new Error("Use: load.mjs plan | load | sample --box west,south,east,north");
  const { newestRelease, openRelease, recordsIn } = await import("./overture-files.mjs");
  const lib = { ...(await rules()), recordsIn };
  const release = option("--release") ?? (await newestRelease());
  if (command === "sample") {
    const [west, south, east, north] = (option("--box") ?? "").split(",").map(Number);
    if (![west, south, east, north].every(Number.isFinite) || west >= east || south >= north) throw new Error("Give --box west,south,east,north.");
    const counter = { bytes: 0 };
    const files = await openRelease(release, counter);
    const wanted = new Set();
    for (let lat = south; lat < north + 0.1; lat += 0.1) for (let lng = west; lng < east + 0.1; lng += 0.1) wanted.add(lib.loadAreaOf(Math.min(lat, north), Math.min(lng, east)));
    const sorted = sorter(lib, wanted);
    for await (const records of recordsIn(files, [{ west, south, east, north }])) sorted.take(records);
    const { places, repeats } = lib.withoutRepeats([...sorted.byArea.values()].flat());
    console.log(JSON.stringify({ release, megabytes: Math.round(counter.bytes / 1e6), kept: places.length, repeats, rejected: sorted.rejected, kinds: tally(places.map((place) => place.segment)) }, null, 2));
    if (option("--out")) fs.writeFileSync(option("--out"), JSON.stringify(places));
    return;
  }
  const to = destination(process.env, option("--production"));
  if (to.refused) throw new Error(to.refused);
  const io = await backend(to);
  const areas = await io.wanted();
  console.log(`${to.name}: ${areas.length} areas wanted, ${areas.filter((area) => area.release === release).length} already on ${release}.`);
  if (command === "plan") return;
  const done = await load({ io, files: await openRelease(release), release, lib, again: argv.includes("--again"), log: console.log });
  console.log(JSON.stringify({ release, ...done }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
