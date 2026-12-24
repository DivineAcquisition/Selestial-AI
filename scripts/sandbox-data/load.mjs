/**
 * Fills a sandbox company with the sample business (docs/environments/07-sample-business.md).
 *
 *   node scripts/sandbox-data/load.mjs <preview|apply|day|status|cleanup-preview> --batch DIR --company ID [--report FILE]
 *
 * It needs, in the environment and never on the command line: CONVEX_DEV_URL and CONVEX_DEV_DEPLOY_KEY for the
 * sandbox's backend, and SANDBOX_OWNER_IDENTITY, the signed-in identity of the company's own Owner as JSON
 * ({"issuer","subject","email","emailVerified"}). The backend checks that person's role on every call, as it does for the
 * app. A production key or address is refused here before anything is read, and by the backend itself again.
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";

import { deploymentFromKey } from "../convex-address.mjs";
import { agents } from "./agents.mjs";
import { batchOf, KINDS } from "./batch.mjs";
import { localDay } from "./clock.mjs";
import { cleanupPreview, importFiles, importReport, outcomes, preview, Refused, services, session, wordsOf } from "./core.mjs";
import { day, ops } from "./ops.mjs";
import { visits } from "./visits.mjs";

const COMMANDS = ["preview", "apply", "day", "status", "cleanup-preview"];

/** The backend this run may use, or the reason it may not. Decided from the key and address alone. */
export function destination(env) {
  const key = (env.CONVEX_DEV_DEPLOY_KEY ?? "").trim();
  const url = (env.CONVEX_DEV_URL ?? "").trim().replace(/\/+$/, "");
  if (!key || !url) return { refused: "Set CONVEX_DEV_URL and CONVEX_DEV_DEPLOY_KEY to the sandbox's backend." };
  if (!key.startsWith("dev:")) return { refused: "That is not a development key. This loader never uses a production or preview key." };
  const name = deploymentFromKey(key);
  if (!name || url !== `https://${name}.convex.cloud`) return { refused: "The address and the key are for different backends." };
  return { key, url, name };
}

export function readBatch(folder) {
  const read = (name) => fs.readFileSync(path.join(folder, name), "utf8");
  return batchOf(JSON.parse(read("manifest.json")), Object.fromEntries(KINDS.map((kind) => [kind, read(`${kind}.csv`)])), read("agent-inputs.jsonl"));
}

function liveIo({ url, key }, identity) {
  const client = new ConvexHttpClient(url, { logger: false });
  client.setAdminAuth(key, { tokenIdentifier: `${identity.issuer}|${identity.subject}`, ...identity });
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  /** A read is safe to send again after a dropped connection. A write is not: its key makes the next run settle it. */
  const query = async (name, args) => {
    for (let i = 0; ; i += 1) {
      try {
        return await client.query(makeFunctionReference(name), args);
      } catch (error) {
        if (error?.data !== undefined || i >= 3 || !/fetch failed|socket|ECONN|50\d/i.test(String(error?.message))) throw error;
        await pause(1000 * 2 ** i);
      }
    }
  };
  return {
    query,
    mutation: (name, args) => client.mutation(makeFunctionReference(name), args),
    upload: async (to, text) => {
      const response = await fetch(to, { method: "POST", headers: { "Content-Type": "text/csv" }, body: text });
      if (!response.ok) throw new Error(`The file could not be uploaded (${response.status}).`);
      return (await response.json()).storageId;
    },
    wait: () => pause(2500),
    now: () => Date.now(),
  };
}

/** Carries out one command. What it answers depends on the command.
 * @param {string} command @param {any} s @param {string} [today] @returns {Promise<any>} */
export async function run(command, s, today) {
  if (command === "preview") return preview(s);
  if (command === "cleanup-preview") return cleanupPreview(s);
  const target = await s.target();
  if (command === "status") return { target, ...outcomes(s) };
  await s.guard(true);
  try {
    if (command === "day" && !s.known.has(`${s.ns}-batch`)) throw new Refused("Load the sample business first: a day is added to one that is there.");
    await services(s);
    const report = command === "day" ? await importReport(s) : await importFiles(s);
    let added;
    if (command === "day") added = await day(s, today);
    else {
      await visits(s);
      await ops(s);
      await agents(s);
    }
    const { run } = await s.q("migration:view");
    return { target, import: { runId: run?.id ?? null, status: run?.status ?? null, counts: report.kinds, problems: report.problems, rows: Object.fromEntries(Object.entries(s.ids).map(([kind, rows]) => [kind, rows.size])) }, ...(added ? { added } : {}), trouble: s.trouble ?? [], ...outcomes(s) };
  } finally {
    await s.release().catch(() => {});
  }
}

async function main(argv) {
  const [command, ...rest] = argv;
  const option = (name) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined);
  if (!COMMANDS.includes(command) || !option("--batch") || !option("--company")) throw new Refused(`Usage: load.mjs <${COMMANDS.join("|")}> --batch DIR --company ID [--report FILE]`);
  const to = destination(process.env);
  if (to.refused) throw new Refused(to.refused);
  let identity;
  try {
    identity = JSON.parse(process.env.SANDBOX_OWNER_IDENTITY ?? "");
  } catch {
    throw new Refused("Set SANDBOX_OWNER_IDENTITY to the Owner's identity, as JSON.");
  }
  const batch = readBatch(path.resolve(option("--batch")));
  const s = session({ io: liveIo(to, identity), batch, companyId: option("--company"), log: (words) => console.error(words) });
  const target = await s.io.query("sandboxSample:target", { companyId: s.companyId });
  if (target.deployment !== to.name) throw new Refused(`The backend says it is ${target.deployment}, not ${to.name}.`);
  const result = await run(command, s, localDay(Date.now(), target.timezone));
  const text = JSON.stringify({ command, at: new Date().toISOString(), namespace: s.ns, anchor: s.day, ...result }, null, 2);
  if (option("--report")) fs.writeFileSync(option("--report"), text + "\n");
  console.log(text);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Refused ? `Refused: ${error.message}` : `Stopped: ${wordsOf(error)}`);
    process.exitCode = 1;
  });
