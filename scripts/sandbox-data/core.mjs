/**
 * Loads one sample batch into a sandbox company through the product's own functions, signed in as its Owner.
 *
 * The caller passes `io`: { query(path, args), mutation(path, args), upload(name, text), wait(), now() }. load.mjs
 * gives the live one; the tests give one that runs against convex-test. Nothing here knows an identity, a price or a
 * total: those come from the batch and from what the app answers.
 *
 * Each step asks the backend first (`sandboxSample.target`) and renews the run's lease before it writes. Every
 * record it adds is remembered on the backend under its sample key, so a second run, a second tab or a run cut off
 * half way finds what is there and adds only what is missing. It never edits a record that already exists.
 */
import { batchProblems } from "./batch.mjs";

export class Refused extends Error {}

/** The words a person would read for what a function refused. */
export const wordsOf = (error) => (typeof error?.data === "string" ? error.data : (error?.data?.message ?? error?.message ?? String(error)));

/**
 * One run against one company. The parts that load things hang what they found on it.
 * @param {{ io: any, batch: any, companyId: string, log?: (words: string) => void, holder?: number }} options
 * @returns {any}
 */
export function session({ io, batch, companyId, log = () => {}, holder = Math.floor(Math.random() * 1e12) }) {
  const ns = batch.manifest.namespace;
  const known = new Map();
  const s = { io, batch, companyId, ns, log, known, day: batch.manifest.anchor };
  s.q = (path, args = {}) => io.query(path, { companyId, ...args });
  /** Every write renews the lease first, which also repeats the backend's own check of what it is. */
  let renewed = 0;
  s.guard = async (force = false) => {
    if (!force && io.now() - renewed < 20_000) return;
    const { held } = await io.mutation("sandboxSample:lease", { companyId, holder });
    if (!held) throw new Refused("Another run is loading this company. Wait for it to finish, then run this again.");
    renewed = io.now();
  };
  s.m = async (path, args = {}) => {
    await s.guard();
    return io.mutation(path, { companyId, ...args });
  };
  s.release = () => io.mutation("sandboxSample:lease", { companyId, holder, release: true });
  s.target = async () => {
    const target = await io.query("sandboxSample:target", { companyId });
    if (target.refusals.length) throw new Refused(target.refusals.join(" "));
    if (target.timezone !== batch.manifest.timeZone) throw new Refused(`The batch is for ${batch.manifest.timeZone} and the company keeps ${target.timezone}. Generate it for the company's timezone.`);
    const problems = batchProblems(batch);
    if (problems.length) throw new Refused(`The batch has ${problems.length} problems: ${problems.slice(0, 5).join("; ")}`);
    s.timezone = target.timezone;
    await s.refreshLedger();
    const loaded = known.get(`${ns}-batch`);
    if (loaded && loaded.why !== batch.manifest.anchor) throw new Refused(`This namespace was already loaded with ${loaded.why} as its first day. Generate the batch again with --start ${loaded.why}, so no date moves under an existing ID.`);
    return target;
  };
  s.refreshLedger = async () => {
    known.clear();
    for (const entry of await io.query("sandboxSample:ledger", { companyId })) known.set(entry.key, entry);
  };
  s.note = async (entries) => {
    for (let i = 0; i < entries.length; i += 100) await s.m("sandboxSample:note", { entries: entries.slice(i, i + 100) });
    for (const entry of entries) known.set(entry.key, { table: null, id: null, why: null, ...entry });
  };
  /** Makes one record for one sample key, once. `make` answers { table, id } or an outcome that made nothing. */
  s.once = async (key, make) => {
    const before = known.get(key);
    if (before && before.outcome !== "failed") return { ...before, again: true };
    let entry;
    try {
      entry = { key, outcome: "created", ...(await make()) };
    } catch (error) {
      if (error instanceof Refused) throw error;
      entry = { key, outcome: "failed", why: wordsOf(error).slice(0, 300) };
      log(`${key}: ${entry.why}`);
    }
    await s.note([entry]);
    return entry;
  };
  return s;
}

/** Waits until `done()` answers something, letting the backend's own workers run. */
export async function until(s, what, done, tries = 240) {
  for (let i = 0; i < tries; i += 1) {
    const answer = await done();
    if (answer) return answer;
    await s.io.wait();
    await s.guard();
  }
  throw new Error(`${what} did not finish.`);
}

// ── Services ─────────────────────────────────────────────────────────────────────────────────────

/** The services the batch names, live in the catalog. A draft is published as it stands; a live one is left alone. */
export async function services(s) {
  const names = [...new Set([...s.batch.rows.recurring, ...s.batch.rows.bookings, ...s.batch.rows.history].map((row) => row.Service))].sort();
  const out = {};
  for (const name of names) {
    const same = (await s.q("services:catalog")).services.filter((row) => row.name.trim().toLowerCase() === name.toLowerCase() && row.status !== "archived");
    if (same.length > 1) throw new Refused(`The catalog has ${same.length} services called ${name}. Archive or rename the ones you don't want used.`);
    let row = same[0];
    if (!row) throw new Refused(`The catalog has no service called ${name}. Start it from its template in Services first.`);
    if (!row.live) {
      let { draft } = await s.q("services:service", { serviceId: row.id });
      if (draft.spec.illustrative) {
        // The template's example amounts are what this sample business charges: the same confirmation Services asks for.
        await s.m("services:saveDraft", { serviceId: row.id, expectedRevision: draft.revision, spec: { ...draft.spec, illustrative: false }, step: "review" });
        ({ draft } = await s.q("services:service", { serviceId: row.id }));
      }
      const { state } = await s.m("services:publishDraft", { serviceId: row.id, expectedRevision: draft.revision, reason: `Published for the sample business ${s.ns}, at the template's amounts.` });
      if (state !== "published") throw new Error(`${name} was not published (${state}).`);
      await s.note([{ key: `${s.ns}-service-${row.key}`, outcome: "created", table: "services", id: row.id, why: "Published the draft that was already in the catalog." }]);
    } else if (!s.known.has(`${s.ns}-service-${row.key}`)) await s.note([{ key: `${s.ns}-service-${row.key}`, outcome: "reused", table: "services", id: row.id }]);
    out[name] = { id: row.id, key: row.key };
  }
  s.services = out;
  return out;
}

// ── The seven files, as one linked migration ─────────────────────────────────────────────────────

const ORDER = ["customers", "properties", "cleaners", "recurring", "bookings", "history", "balances"];
const fileName = (s, kind) => `${s.ns}_${s.batch.manifest.anchor}_${kind}.csv`;

export async function importFiles(s) {
  const wanted = ORDER.map((kind) => fileName(s, kind));
  let view = await s.q("migration:view");
  const ours = view?.files.filter((file) => wanted.includes(file.name)) ?? [];
  const strangers = view?.files.filter((file) => !wanted.includes(file.name)) ?? [];
  if (strangers.length) throw new Refused(`This company's migration already holds other files (${strangers.map((file) => file.name).join(", ")}). Nothing was added to it.`);
  if (!view) {
    await s.m("migration:open");
    view = await s.q("migration:view");
  }
  await s.note([{ key: `${s.ns}-batch`, outcome: "created", table: "migrations", id: view.migration.id, why: s.batch.manifest.anchor }]);
  if (!view.run) {
    if (view.migration.wants.length !== ORDER.length) await s.m("migration:save", { revision: view.migration.revision, source: "spreadsheet", wants: ORDER });
    for (const kind of ORDER) {
      if (ours.some((file) => file.name === fileName(s, kind))) continue;
      const url = await s.m("migration:uploadUrl");
      await s.m("migration:addFile", { storageId: await s.io.upload(url, s.batch.files[kind]), name: fileName(s, kind) });
    }
    view = await until(s, "Reading the files", async () => {
      const now = await s.q("migration:view");
      return now.files.length === ORDER.length && now.files.every((file) => file.status !== "reading") ? now : null;
    });
    for (const kind of ORDER) {
      const file = view.files.find((row) => row.name === fileName(s, kind));
      if (file.status !== "ready") throw new Error(`${file.name} could not be read: ${file.problem ?? file.status}`);
      if (file.kind !== kind) await s.m("migration:setFileKind", { fileId: file.id, kind });
      if (file.rowCount !== s.batch.rows[kind].length) throw new Error(`${file.name} was read as ${file.rowCount} rows, not ${s.batch.rows[kind].length}.`);
      const fresh = (await s.q("migration:view")).files.find((row) => row.id === file.id);
      if (!fresh.mappingConfirmed) await s.m("migration:setMapping", { fileId: file.id, mapping: fresh.mapping, confirm: true });
    }
    await settled(s);
    const { migration } = await s.q("migration:view");
    for (const { name } of (migration.serviceNames ?? []).map((row) => (typeof row === "string" ? { name: row } : row))) {
      const service = s.services[Object.keys(s.services).find((known) => known.toLowerCase() === name.trim().toLowerCase())];
      if (service && migration.serviceMap.find((row) => row.name.toLowerCase() === name.toLowerCase())?.serviceId !== service.id) await s.m("migration:mapService", { name, serviceId: service.id });
    }
    await settled(s);
    if (!migration.timezoneConfirmed) await s.m("migration:save", { revision: (await s.q("migration:view")).migration.revision, timezoneConfirmed: true });
    await settled(s);
    const { blockers } = await s.q("migration:readiness");
    if (blockers.length) throw new Refused(`The import can't start: ${blockers.join(" ")}`);
  }
  if (!view.run || (await s.q("migration:view")).run?.status === "cancelled") await s.m("migration:startImport");
  await until(s, "The import", async () => {
    const { run } = await s.q("migration:view");
    if (run?.status === "failed") throw new Error(`The import stopped: ${run.problem}`);
    return run?.status === "done" ? run : null;
  });
  return importReport(s);
}

const settled = (s) =>
  until(s, "Checking the rows", async () => {
    const { migration } = await s.q("migration:view");
    return !migration.checking && !migration.dirty;
  });

/** What the migration itself says it did, and the record each source row became. */
export async function importReport(s) {
  const report = await s.q("migration:report");
  s.ids = {};
  for (const kind of ORDER) {
    s.ids[kind] = new Map();
    for (let offset = 0; ; offset += 100) {
      const page = await s.q("migration:rows", { kind, filter: "all", offset, limit: 100 });
      for (const row of page.rows) if (row.result?.id) s.ids[kind].set(Object.values(s.batch.rows[kind][row.index])[0], { table: row.result.table, id: row.result.id, outcome: row.result.outcome });
      if (offset + 100 >= page.total) break;
    }
  }
  return report;
}

// ── Looking before writing ───────────────────────────────────────────────────────────────────────

/** What a run would do, from reads alone: who is there already, what matches, what is held and what can't leave. */
export async function preview(s) {
  const target = await s.target();
  const now = s.io.now();
  const DAY = 86_400_000;
  const [customers, cleaners, jobs, catalog, migration] = [
    await s.q("customers:list"),
    await s.q("cleaners:list"),
    await s.q("jobs:list", { from: now - 60 * DAY, to: now + 60 * DAY }),
    (await s.q("services:catalog")).services,
    await s.q("migration:view"),
  ];
  const wanted = [...new Set([...s.batch.rows.recurring, ...s.batch.rows.bookings].map((row) => row.Service))].sort();
  const emails = new Map(s.batch.rows.customers.map((row) => [row.Email.toLowerCase(), row]));
  const matches = customers.filter((row) => row.email && emails.has(row.email.toLowerCase()));
  const strangers = (migration?.files ?? []).filter((file) => !ORDER.some((kind) => file.name === fileName(s, kind)));
  const dates = [...s.batch.rows.history.map((row) => row["Completed date"]), ...s.batch.rows.bookings.map((row) => row["Booking date"])].sort();
  return {
    target,
    namespace: s.ns,
    anchor: s.day,
    timezone: s.timezone,
    dates: { from: dates[0], to: dates.at(-1) },
    present: { customers: customers.length, readyCleaners: cleaners.length, jobs: jobs.length, sampleKeys: s.known.size },
    services: wanted.map((name) => {
      const row = catalog.find((one) => one.name.toLowerCase() === name.toLowerCase() && one.status !== "archived");
      return { name, now: !row ? "missing" : row.live ? "published: used as it is" : "draft: will be published" };
    }),
    matches: { customers: matches.length, note: matches.length && !s.known.size ? "Rows with a sample address that no earlier run recorded. The import's own matching decides what each becomes." : null },
    migration: migration ? { files: migration.files.length, run: migration.run?.status ?? null, otherFiles: strangers.map((file) => file.name) } : null,
    inserts: Object.fromEntries(ORDER.map((kind) => [kind, s.batch.rows[kind].length])),
    inputs: s.batch.inputs.length,
    held: { cleaners: "start in onboarding", recurring: "stay in setup until the Owner releases them", bookings: "are held until the Owner releases them", history: "is reference only", balances: "are reference only and never payable" },
    protections: ["The outbound firewall is loaded and no host is let through.", "Live AI is off, so no model is called.", "No test recipient is set, so no message has an address to go to.", "Every sample address ends in .invalid."],
  };
}

/** Which records a cleanup would cover, counted from the ledger and the import. It removes nothing, and nothing here can. */
export async function cleanupPreview(s) {
  await s.target();
  const byTable = {};
  for (const entry of s.known.values()) if (entry.id && entry.outcome === "created") (byTable[entry.table] ??= new Set()).add(entry.id);
  if ((await s.q("migration:view"))?.run) {
    await importReport(s);
    for (const rows of Object.values(s.ids)) for (const row of rows.values()) if (row.outcome === "created") (byTable[row.table] ??= new Set()).add(row.id);
  }
  return { removed: 0, wouldCover: Object.fromEntries(Object.entries(byTable).map(([table, ids]) => [table, ids.size]).sort()) };
}

/** How the ledger stands: every sample input by kind and outcome, then the records the scenarios needed. */
export function outcomes(s) {
  const inputs = {};
  const sources = new Set();
  for (const input of s.batch.inputs) {
    sources.add(input.source);
    const outcome = s.known.get(input.source)?.outcome ?? "not run";
    (inputs[input.kind] ??= {})[outcome] = (inputs[input.kind]?.[outcome] ?? 0) + 1;
  }
  const supporting = {};
  for (const entry of s.known.values()) if (!sources.has(entry.key)) (supporting[entry.outcome] ??= []).push(`${entry.key.slice(s.ns.length + 1)}${entry.table ? ` (${entry.table})` : ""}${["failed", "unsupported"].includes(entry.outcome) ? `: ${entry.why}` : ""}`);
  return { inputs, supporting };
}
