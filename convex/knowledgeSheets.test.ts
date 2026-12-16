/**
 * @vitest-environment edge-runtime
 */
/**
 * Google Drive and Sheets as sources agents use (docs/knowledge/00-architecture.md › Sheets as data, Trusted sources).
 *
 *  - A spreadsheet chosen under Integrations › Google Sheets is sent to Company Knowledge in one step, read with the
 *    Sheets connection's own token, and read again every day.
 *  - Its rows become reference entries cut between rows, each passage carrying its sheet and columns, so an agent's
 *    lookup ("deep clean 3 bedrooms") finds the whole row.
 *  - An Owner may trust it: what is read is approved without review, now and on every change; rows that left the sheet
 *    are archived. Untrusted, or once that Owner is no longer an Owner, changes wait for review as before.
 *
 * Every Google call is faked.
 */
import { strToU8, zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { SCOPE } from "./lib/google/features";
import { retrieve, type Reader } from "./lib/knowledge/retrieve";

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 5)));
const ENV = { GOOGLE_CLIENT_ID: "client-id.apps.test", GOOGLE_CLIENT_SECRET: "client-secret-not-real", MAILBOX_TOKEN_KEY: KEY, CONVEX_SITE_URL: "https://deployment.convex.site.test", APP_ORIGIN: "https://app.selestial.test" };
const b64url = (value: object) => btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const SHEET_MIME = "application/vnd.google-apps.spreadsheet";
const SPREADSHEET = "1PrIcEsAbCdEfGhIjKlMnOpQrStUvWxYz012345";

function xlsx(name: string, rows: string[][]): Uint8Array {
  const strings: string[] = [];
  const at = (s: string) => (strings.includes(s) ? strings.indexOf(s) : strings.push(s) - 1);
  const xml = rows.map((row, r) => `<row r="${r + 1}">${row.map((cell, c) => `<c r="${String.fromCharCode(65 + c)}${r + 1}" t="s"><v>${at(cell)}</v></c>`).join("")}</row>`).join("");
  return zipSync({
    "xl/workbook.xml": strToU8(`<workbook><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8('<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
    "xl/worksheets/sheet1.xml": strToU8(`<worksheet><sheetData>${xml}</sheetData></worksheet>`),
    "xl/sharedStrings.xml": strToU8(`<sst>${strings.map((s) => `<si><t>${s}</t></si>`).join("")}</sst>`),
  });
}

const PRICES = [
  ["Service", "Bedrooms", "Price"],
  ["Standard clean", "2", "$140"],
  ["Deep clean", "3", "$240"],
  ["Move-out clean", "4", "$380"],
];

let sheet = { version: "1", rows: PRICES, gone: false };
let calls: string[] = [];

function fakeGoogle() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      if (url.includes("oauth2.googleapis.com/token")) return json({ access_token: "access-sheets", refresh_token: "refresh-1", scope: `openid email ${SCOPE.driveFile}`, expires_in: 3600, id_token: `${b64url({ alg: "none" })}.${b64url({ sub: "sub-1", email: "owner@alpha.test" })}.sig` });
      if (url.startsWith("https://sheets.googleapis.com/v4/spreadsheets/")) {
        return json({ spreadsheetId: SPREADSHEET, properties: { title: "Price list" }, sheets: [{ properties: { sheetId: 0, title: "Prices", index: 0, sheetType: "GRID", gridProperties: { rowCount: sheet.rows.length, columnCount: 3 } } }] });
      }
      const id = /\/drive\/v3\/files\/([^/?]+)/.exec(url)?.[1];
      if (id !== SPREADSHEET || sheet.gone) return json({ error: { code: 404 } }, 404);
      if (url.includes("/export")) return new Response(xlsx("Prices", sheet.rows) as BodyInit, { status: 200 });
      return json({ id, name: "Price list", mimeType: SHEET_MIME, version: sheet.version, modifiedTime: `2027-03-0${sheet.version}T00:00:00Z`, capabilities: { canDownload: true } });
    }),
  );
}

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

async function runImports(t: T) {
  const jobs = await t.run(async (ctx) => (await ctx.db.query("googleJobs").collect()).filter((j) => j.kind === "knowledge_import" && j.status === "queued"));
  for (const job of jobs) {
    await t.run((ctx) => ctx.db.patch(job._id, { status: "running", attempts: 1 }));
    await t.action(internal.googleWork.run, { jobId: job._id });
  }
  return jobs;
}

async function setup(trusted: boolean) {
  const t = start();
  const owner = await company(t, "owner-s", "Sheet Cleaning");
  const managerAs = await addMember(t, owner.as, owner.companyId, "manager-s", "manager");
  const companyId = owner.companyId;
  await owner.as.mutation(api.knowledgeBase.start, { companyId });
  fakeGoogle();
  const { url } = await owner.as.mutation(api.google.startConnect, { companyId, feature: "sheets" });
  const response = await t.fetch(`/oauth/google/callback?state=${encodeURIComponent(new URL(url).searchParams.get("state")!)}&code=c`, { method: "GET" });
  await owner.as.mutation(api.google.confirmConnect, { companyId, token: new URL(response.headers.get("location")!).searchParams.get("pending")! });
  // Chosen for imports under Integrations › Google Sheets, as today.
  const sheetSourceId = await owner.as.mutation(api.googleSheets.choose, { companyId, spreadsheetId: SPREADSHEET, name: "Price list" });
  await settle(t);
  // One click: it is Company Knowledge too.
  const sent = await owner.as.mutation(api.googleSheets.useAsKnowledge, { companyId, sourceId: sheetSourceId, trusted });
  await t.action(internal.googleWork.verifyResource, { resourceId: sent.resourceId });
  const jobs = await runImports(t);
  return { t, owner, managerAs, companyId, sheetSourceId, resourceId: sent.resourceId, jobs };
}

type S = Awaited<ReturnType<typeof setup>>;
// Dispatch, working inside the company: a sheet lands in Business policies, which agents use internally until a person lets them quote it.
const DISPATCH: Reader = { kind: "agent", agent: "dispatch", audience: "team" };
const lookup = (s: S, query: string, reader: Reader = DISPATCH) => s.t.run((ctx) => retrieve(ctx, { companyId: s.companyId, reader, query, now: Date.now() }));
const entriesOf = (s: S) => s.t.run(async (ctx) => (await ctx.db.query("knowledgeEntries").collect()).filter((e) => e.companyId === s.companyId && e.origin === "drive"));
const openRevisions = (s: S) => s.t.run(async (ctx) => (await ctx.db.query("knowledgeReviews").collect()).filter((r) => r.companyId === s.companyId && r.status === "open" && (r.kind === "revision" || r.kind === "proposal")));

/** The sheet changes in Google, and a person presses Sync now a while later. */
async function change(s: S, rows: string[][], version: string) {
  sheet = { ...sheet, rows, version };
  vi.setSystemTime(Date.now() + 10 * 60_000);
  await s.managerAs.mutation(api.knowledgeDrive.syncNow, { companyId: s.companyId });
  await runImports(s.t);
}

describe("Google Sheets as data agents look up", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
    sheet = { version: "1", rows: PRICES, gone: false };
    calls = [];
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("sends a chosen spreadsheet to knowledge, read with the Sheets connection, and trusted rows go live for agents", async () => {
    const s = await setup(true);
    // Read with Google Sheets' own connection: Drive was never connected.
    expect(s.jobs).toHaveLength(1);
    const connection = await s.t.run((ctx) => ctx.db.get(s.jobs[0].connectionId!));
    expect((connection as Doc<"googleConnections"> | null)?.feature).toBe("sheets");
    expect(calls.some((u) => u.includes(`/files/${SPREADSHEET}/export`))).toBe(true);

    // Trusted: drafted by sheet, as a reference entry, and approved in the Owner's name without a review.
    const entries = await entriesOf(s);
    expect(entries.map((e) => [e.title, e.kind, e.status])).toEqual([["Sheet: Prices", "reference", "approved"]]);
    expect(await openRevisions(s)).toEqual([]);
    const version = await s.t.run(async (ctx) => (await ctx.db.query("knowledgeVersions").collect()).find((v) => v.entryId === entries[0]._id)!);
    const owner = await s.t.run(async (ctx) => (await ctx.db.query("members").collect()).find((m) => m.companyId === s.companyId && m.role === "owner")!);
    expect(version).toMatchObject({ state: "approved", decidedBy: owner._id, note: expect.stringContaining("trusted") });

    // An agent's lookup finds the whole row, with the sheet's columns.
    const found = await lookup(s, "deep clean 3 bedrooms price");
    expect(found.passages[0].text).toContain("- Row 3: Service: Deep clean; Bedrooms: 3; Price: $240");
    expect(found.passages[0].text).toContain("Columns: Service | Bedrooms | Price");
    expect(found.passages[0]).toMatchObject({ title: "Sheet: Prices", kind: "reference", sourceLabel: "Price list" });

    // The Sheets page shows it is Company Knowledge, trusted; the Drive integration page does not list it.
    const status = await s.owner.as.query(api.googleSheets.status, { companyId: s.companyId });
    expect(status.sources[0].knowledge).toMatchObject({ resourceId: s.resourceId, trusted: true, status: "ready", access: "verified" });
    expect(await s.owner.as.query(api.googleDrive.sources, { companyId: s.companyId })).toEqual([]);
    const overview = await s.managerAs.query(api.knowledgeDrive.overview, { companyId: s.companyId });
    expect(overview).toMatchObject({ connected: false, sheetsConnected: true, canTrust: false, choices: [expect.objectContaining({ label: "Price list", spreadsheet: true, from: "sheets", trusted: true })] });

    // Sending it again changes nothing.
    expect(await s.owner.as.mutation(api.googleSheets.useAsKnowledge, { companyId: s.companyId, sourceId: s.sheetSourceId })).toMatchObject({ resourceId: s.resourceId, added: false });
  });

  it("keeps a trusted sheet current on its own: changes go live, rows that left are no longer used", async () => {
    const s = await setup(true);
    await change(s, [PRICES[0], PRICES[1], ["Deep clean", "3", "$260"], PRICES[3]], "2");
    expect((await lookup(s, "deep clean 3 bedrooms price")).passages[0].text).toContain("Price: $260");
    expect(await openRevisions(s)).toEqual([]);

    // The daily pass reads it again with the Sheets connection, by itself.
    sheet = { ...sheet, rows: [PRICES[0], PRICES[1], ["Deep clean", "3", "$275"], PRICES[3]], version: "3" };
    vi.setSystemTime(Date.now() + 86_400_000);
    await s.t.mutation(internal.knowledgeMaintenance.company, { companyId: s.companyId });
    expect(await runImports(s.t)).toHaveLength(1);
    expect((await lookup(s, "deep clean 3 bedrooms price")).passages[0].text).toContain("Price: $275");

    // A long sheet is split between rows into parts; when it shrinks, the part that left is archived.
    const many = [PRICES[0], ...Array.from({ length: 900 }, (_, i) => [`Window wash ${i + 1}`, String((i % 6) + 1), `$${100 + i}`])];
    await change(s, many, "4");
    const parts = (await entriesOf(s)).filter((e) => e.status === "approved").map((e) => e.title).sort();
    expect(parts).toEqual(["Sheet: Prices (part 1)", "Sheet: Prices (part 2)"]);
    // (The test database's search isn't ranked, so the lookup names the row's own figure; Convex ranks rare words first.)
    expect((await lookup(s, "850")).passages.some((p) => p.text.includes("Window wash 850;"))).toBe(true);
    await change(s, many.slice(0, 400), "5");
    expect((await entriesOf(s)).filter((e) => e.status === "approved").map((e) => e.title)).toEqual(["Sheet: Prices"]);
    expect((await lookup(s, "850")).passages.filter((p) => p.text.includes("Window wash 850;"))).toEqual([]);
    expect((await lookup(s, "350")).passages.some((p) => p.text.includes("Window wash 350;"))).toBe(true);
  });

  it("waits for review when not trusted, when trust is taken back, and when the trusting Owner is no longer one", async () => {
    const s = await setup(false);
    // Not trusted: read and listed, but nothing is drafted or used until a person acts, as for any Drive file.
    expect(await entriesOf(s)).toEqual([]);
    expect((await lookup(s, "deep clean 3 bedrooms price")).passages).toEqual([]);

    // Office and Managers can't trust a source; the Owner can, and what was read goes live at once.
    const office = await addMember(s.t, s.owner.as, s.companyId, "office-s", "office");
    await expect(office.mutation(api.knowledgeDrive.setTrusted, { companyId: s.companyId, resourceId: s.resourceId, trusted: true })).rejects.toThrow();
    await expect(s.managerAs.mutation(api.knowledgeDrive.setTrusted, { companyId: s.companyId, resourceId: s.resourceId, trusted: true })).rejects.toThrow();
    await expect(s.managerAs.mutation(api.googleSheets.useAsKnowledge, { companyId: s.companyId, sourceId: s.sheetSourceId })).rejects.toThrow();
    expect(await s.owner.as.mutation(api.knowledgeDrive.setTrusted, { companyId: s.companyId, resourceId: s.resourceId, trusted: true })).toEqual({ sources: 1 });
    await settle(s.t);
    expect((await lookup(s, "deep clean 3 bedrooms price")).passages[0].text).toContain("$240");

    // Trust taken back: a change waits in Needs review; agents keep the approved row.
    await s.owner.as.mutation(api.knowledgeDrive.setTrusted, { companyId: s.companyId, resourceId: s.resourceId, trusted: false });
    await change(s, [PRICES[0], PRICES[1], ["Deep clean", "3", "$260"], PRICES[3]], "2");
    expect((await lookup(s, "deep clean 3 bedrooms price")).passages[0].text).toContain("$240");
    expect(await openRevisions(s)).toHaveLength(1);

    // Trusted again by the Owner, who is then made a Manager: their trust ends, and changes wait again.
    await s.owner.as.mutation(api.knowledgeDrive.setTrusted, { companyId: s.companyId, resourceId: s.resourceId, trusted: true });
    await settle(s.t);
    expect((await lookup(s, "deep clean 3 bedrooms price")).passages[0].text).toContain("$260");
    await s.t.run(async (ctx) => {
      const owner = (await ctx.db.query("members").collect()).find((m) => m.companyId === s.companyId && m.role === "owner")!;
      await ctx.db.patch(owner._id, { role: "manager" });
    });
    await change(s, [PRICES[0], PRICES[1], ["Deep clean", "3", "$290"], PRICES[3]], "3");
    expect((await lookup(s, "deep clean 3 bedrooms price")).passages[0].text).toContain("$260");
    expect(await openRevisions(s)).toHaveLength(1);
    expect((await s.managerAs.query(api.knowledgeDrive.overview, { companyId: s.companyId }))!.choices[0].trusted).toBe(false);
  });

  it("stops using the sheet when it is no longer knowledge, or Google Sheets is disconnected", async () => {
    const s = await setup(true);
    await s.owner.as.mutation(api.google.disconnect, { companyId: s.companyId, feature: "sheets" });
    await settle(s.t);
    expect((await lookup(s, "deep clean 3 bedrooms price")).passages).toEqual([]);
    const sources = await s.t.run(async (ctx) => (await ctx.db.query("knowledgeSources").collect()).filter((x) => x.kind === "drive"));
    expect(sources.map((x) => [x.status, x.statusNote])).toEqual([["disconnected", expect.stringContaining("Google Sheets was disconnected")]]);
    expect(await s.t.run(async (ctx) => (await ctx.db.query("knowledgeExtractions").collect()).filter((x) => x.text !== undefined).length)).toBe(0);
  });
});
