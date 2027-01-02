/**
 * @vitest-environment edge-runtime
 *
 * Settings › Connected apps › Google Sheets: a one-time, reviewed import from a spreadsheet the Owner chose.
 * Connect → choose a spreadsheet → choose a worksheet → preview → add it to the import, where it is reviewed like
 * an uploaded CSV. Every Google call is faked; only GET requests reach the Sheets API.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, loseJob, NOW, refusal, start, sweepAfter, type T } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { SCOPE } from "./lib/google/features";
import { columnLetter, isSpreadsheetId, sheetProblem, tableToCsv, toTable, worksheetRange } from "./lib/google/sheets";
import { GoogleError } from "./lib/google/http";

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 11)));
const ENV = { GOOGLE_CLIENT_ID: "client-id.apps.test", GOOGLE_CLIENT_SECRET: "client-secret-not-real", MAILBOX_TOKEN_KEY: KEY, CONVEX_SITE_URL: "https://deployment.convex.site.test", APP_ORIGIN: "https://app.selestial.test" };
const b64url = (value: object) => btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const SHEET = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";

const CLIENTS = [
  ["Client list for spring", "", "", "", ""],
  [],
  ["Display Name", "E-mails", "Main Phone #s", "Service Street 1", "Service City", "Service State", "Service Zip code"],
  ["Dana Whitfield", "dana@example.com", "512-555-0101", "12 Elm St", "Austin", "TX", "78701"],
  ["Sam Existing", "sam@example.com", "512-555-0199", "5 Oak St", "Austin", "TX", "78701"],
  ["", "nobody@example.com", "", "", "", "", ""],
];

type Fake = { revoked?: boolean; authEnded?: boolean; values?: string[][] };

function fakeGoogle(state: Fake = {}) {
  const calls: { url: string; method: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ url, method });
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      if (url.includes("oauth2.googleapis.com/token")) {
        if (state.authEnded) return json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, 400);
        return json({ access_token: "access-1", refresh_token: "refresh-1", scope: `openid email ${SCOPE.driveFile}`, expires_in: 3600, id_token: `${b64url({ alg: "none" })}.${b64url({ sub: "sub-1", email: "owner@alpha.test" })}.sig` });
      }
      if (url.startsWith("https://sheets.googleapis.com/v4/spreadsheets/")) {
        if (state.revoked) return json({ error: { code: 404, message: "Requested entity was not found.", status: "NOT_FOUND" } }, 404);
        if (url.includes("/values/")) return json({ range: "Clients!A1:DP40", majorDimension: "ROWS", values: state.values ?? CLIENTS });
        return json({
          spreadsheetId: SHEET,
          properties: { title: "Spring clients" },
          sheets: [
            { properties: { sheetId: 0, title: "Clients", index: 0, sheetType: "GRID", gridProperties: { rowCount: 6, columnCount: 7 } } },
            { properties: { sheetId: 7, title: "Old 'notes'", index: 1, sheetType: "GRID", gridProperties: { rowCount: 3, columnCount: 2 } } },
            { properties: { sheetId: 9, title: "Hidden tab", index: 2, sheetType: "GRID", hidden: true, gridProperties: { rowCount: 3, columnCount: 2 } } },
            { properties: { sheetId: 11, title: "Chart", index: 3, sheetType: "OBJECT" } },
          ],
        });
      }
      return json({ error: "not faked" }, 404);
    }),
  );
  return calls;
}

type As = Awaited<ReturnType<typeof company>>["as"];
// The migration checks a file 800 ms after it is read (convex/migration.ts), so time moves on past that.
const settle = async (t: T) => {
  for (let i = 0; i < 6; i += 1) {
    vi.advanceTimersByTime(1000);
    await t.finishInProgressScheduledFunctions();
  }
};

async function connectSheets(t: T, as: As, companyId: Id<"companies">) {
  const { url } = await as.mutation(api.google.startConnect, { companyId, feature: "sheets" });
  // Google is asked only for the files the Owner picks.
  expect(new URL(url).searchParams.get("scope")).toContain(SCOPE.driveFile);
  expect(new URL(url).searchParams.get("scope")).not.toMatch(/spreadsheets(\s|$)|drive(\s|$)|drive\.readonly/);
  fakeGoogle();
  const response = await t.fetch(`/oauth/google/callback?state=${encodeURIComponent(new URL(url).searchParams.get("state")!)}&code=c`, { method: "GET" });
  const back = new URL(response.headers.get("location")!);
  expect(back.pathname).toBe("/app/settings/connected-apps/google-sheets");
  await as.mutation(api.google.confirmConnect, { companyId, token: back.searchParams.get("pending")! });
}

async function chosen(t: T, as: As, companyId: Id<"companies">) {
  await connectSheets(t, as, companyId);
  const calls = fakeGoogle();
  const sourceId = await as.mutation(api.googleSheets.choose, { companyId, spreadsheetId: SHEET, name: "Spring clients.xlsx" });
  await settle(t);
  return { sourceId, calls };
}

describe("Reading a worksheet", () => {
  it("finds the header below a title, pads short rows and drops empty ones", () => {
    expect(toTable(CLIENTS)).toEqual({
      header: CLIENTS[2],
      rows: [CLIENTS[3], CLIENTS[4], ["", "nobody@example.com", "", "", "", "", ""]],
    });
    expect(toTable([[], [""]])).toBeNull();
  });

  it("writes CSV a spreadsheet would, and quotes worksheet names safely", () => {
    expect(tableToCsv({ header: ["Name", "Notes"], rows: [["Dana, Jr.", 'Says "hi"\nthen leaves']] })).toBe('Name,Notes\r\n"Dana, Jr.","Says ""hi""\nthen leaves"\r\n');
    expect(worksheetRange("Old 'notes'", 10, 3)).toBe("'Old ''notes'''!A1:C10");
    expect(columnLetter(1)).toBe("A");
    expect(columnLetter(27)).toBe("AA");
    expect(isSpreadsheetId(SHEET)).toBe(true);
    expect(isSpreadsheetId("../etc/passwd")).toBe(false);
  });

  it("tells access removed from a sign-in Google ended", () => {
    expect(sheetProblem(new GoogleError("not_found", "nope", 404)).state).toBe("access_removed");
    expect(sheetProblem(new GoogleError("forbidden", "The caller does not have permission", 403)).state).toBe("access_removed");
    expect(sheetProblem(new GoogleError("auth", "invalid", 401)).state).toBe("reconnect_required");
  });
});

describe("Google Sheets", () => {
  let t: T;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(NOW);
    for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
    t = start();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("connects, lists the worksheets of the chosen spreadsheet, and previews the one chosen, reading only", async () => {
    const { as, companyId } = await company(t, "owner", "Alpha");
    expect((await as.query(api.googleSheets.status, { companyId })).state).toBe("not_connected");
    const { sourceId, calls } = await chosen(t, as, companyId);
    let status = await as.query(api.googleSheets.status, { companyId });
    expect(status.state).toBe("connected");
    expect(status.account?.email).toBe("owner@alpha.test");
    const source = status.sources[0];
    // The name Google gives, and only worksheets with rows: no hidden tab, no chart.
    expect(source).toMatchObject({ id: sourceId, name: "Spring clients", status: "ready", sheetId: null, preview: null });
    expect(source.worksheets.map((w) => w.title)).toEqual(["Clients", "Old 'notes'"]);

    await as.mutation(api.googleSheets.selectWorksheet, { companyId, sourceId, sheetId: 0 });
    await settle(t);
    status = await as.query(api.googleSheets.status, { companyId });
    expect(status.sources[0].preview).toMatchObject({ sheetId: 0, header: CLIENTS[2], rowCount: 5 });
    expect(status.sources[0].preview!.rows[0]).toEqual(CLIENTS[3]);
    expect(calls.filter((c) => c.url.includes("sheets.googleapis.com")).every((c) => c.method === "GET")).toBe(true);

    // The card on Settings › Connected apps says the same.
    const live = (await as.query(api.integrations.overview, { companyId })).live as Record<string, { state: string; detail: string | null }>;
    expect(live["google-sheets"]).toMatchObject({ state: "connected", detail: "owner@alpha.test", health: "healthy", notice: null });
  });

  it("adds the worksheet to the import as a reviewed file, finds duplicates and missing names, and creates nothing yet", async () => {
    const { as, companyId } = await company(t, "owner", "Alpha");
    await as.mutation(api.clients.create, { companyId, type: "person", name: "Sam Existing", kind: "home", contact: { name: "Sam Existing", email: "sam@example.com" }, property: { address: { line1: "5 Oak St", city: "Austin", region: "TX", postalCode: "78701" }, kind: "home" }, addAnyway: true });
    const before = await t.run(async (ctx) => ({ customers: (await ctx.db.query("customers").collect()).length, jobs: (await ctx.db.query("jobs").collect()).length, messages: (await ctx.db.query("messages").collect()).map((m) => JSON.stringify(m)) }));
    const { sourceId } = await chosen(t, as, companyId);
    await as.mutation(api.googleSheets.selectWorksheet, { companyId, sourceId, sheetId: 0 });
    await settle(t);
    expect(await as.mutation(api.googleSheets.stage, { companyId, sourceId, sheetId: 0 })).toEqual({ started: true });
    await settle(t);

    const status = await as.query(api.googleSheets.status, { companyId });
    expect(status.imports).toHaveLength(1);
    expect(status.imports[0]).toMatchObject({ spreadsheetName: "Spring clients", sheetTitle: "Clients", status: "ready", rowCount: 3, kind: "customers" });
    const view = (await as.query(api.migration.view, { companyId }))!;
    expect(view.migration.source).toBe("spreadsheet");
    expect(view.files[0]).toMatchObject({ name: "Spring clients › Clients", origin: { kind: "google_sheets", spreadsheetId: SHEET, sheetId: 0, sheetTitle: "Clients" } });

    // The same review as an upload: Sam is matched, never merged; a row with no name needs fixing.
    const rows = (await as.query(api.migration.rows, { companyId, kind: "customers", filter: "all", offset: 0, limit: 50 })).rows;
    const by = (email: string) => rows.find((r) => r.values.email === email)!;
    expect(by("dana@example.com").state).toBe("ready");
    expect(by("sam@example.com").state).toBe("duplicate");
    expect(by("nobody@example.com")).toMatchObject({ state: "error", problems: ["It has no client or company name."] });

    // Adding the unchanged worksheet again adds nothing twice.
    await as.mutation(api.googleSheets.stage, { companyId, sourceId, sheetId: 0 });
    await settle(t);
    const again = await as.query(api.googleSheets.status, { companyId });
    expect(again.imports).toHaveLength(1);
    expect(again.sources[0].problem).toMatch(/hasn't changed since it was added/);

    // Nothing was created, booked or sent by adding it.
    const after = await t.run(async (ctx) => ({ customers: (await ctx.db.query("customers").collect()).length, jobs: (await ctx.db.query("jobs").collect()).length, messages: (await ctx.db.query("messages").collect()).map((m) => JSON.stringify(m)) }));
    expect(after).toEqual(before);
  });

  it("says plainly when a worksheet has no rows under its column names", async () => {
    const { as, companyId } = await company(t, "owner", "Alpha");
    const { sourceId } = await chosen(t, as, companyId);
    fakeGoogle({ values: [["Display Name", "E-mails"]] });
    await as.mutation(api.googleSheets.selectWorksheet, { companyId, sourceId, sheetId: 0 });
    await settle(t);
    await as.mutation(api.googleSheets.stage, { companyId, sourceId, sheetId: 0 });
    await settle(t);
    const status = await as.query(api.googleSheets.status, { companyId });
    expect(status.imports).toEqual([]);
    expect(status.sources[0].problem).toMatch(/no rows under the column names/);
  });

  it("shows access removed when the spreadsheet is unshared, and reconnect required when Google ends the sign-in", async () => {
    const { as, companyId } = await company(t, "owner", "Alpha");
    const { sourceId } = await chosen(t, as, companyId);
    fakeGoogle({ revoked: true });
    await as.mutation(api.googleSheets.refresh, { companyId, sourceId });
    await settle(t);
    let status = await as.query(api.googleSheets.status, { companyId });
    expect(status.state).toBe("access_removed");
    expect(status.sources[0]).toMatchObject({ status: "access_removed", problem: expect.stringMatching(/choose it again/i) });
    let live = (await as.query(api.integrations.overview, { companyId })).live as Record<string, { state: string; detail: string | null }>;
    expect(live["google-sheets"]).toMatchObject({ state: "in_progress", detail: "Access removed", health: "permission_required", notice: { title: "Google Sheets needs permission again" } });

    // Choosing it again in Google's chooser gives access back.
    fakeGoogle();
    await as.mutation(api.googleSheets.choose, { companyId, spreadsheetId: SHEET, name: "Spring clients" });
    await settle(t);
    expect((await as.query(api.googleSheets.status, { companyId })).state).toBe("connected");

    fakeGoogle({ authEnded: true });
    await as.mutation(api.googleSheets.refresh, { companyId, sourceId });
    await settle(t);
    status = await as.query(api.googleSheets.status, { companyId });
    expect(status.state).toBe("reconnect_required");
    live = (await as.query(api.integrations.overview, { companyId })).live as typeof live;
    expect(live["google-sheets"]).toMatchObject({ state: "in_progress", detail: "Reconnect needed", health: "reconnection_required" });
    expect(await refusal(as.mutation(api.googleSheets.selectWorksheet, { companyId, sourceId, sheetId: 0 }))).toBeTruthy();
  });

  it("keeps a company's spreadsheets to itself, the Owner choosing them and Office reading no rows", async () => {
    const alpha = await company(t, "owner", "Alpha");
    const { sourceId } = await chosen(t, alpha.as, alpha.companyId);
    const bravo = await company(t, "owner-b", "Bravo");
    await connectSheets(t, bravo.as, bravo.companyId);
    fakeGoogle();
    for (const call of [
      bravo.as.mutation(api.googleSheets.selectWorksheet, { companyId: bravo.companyId, sourceId, sheetId: 0 }),
      bravo.as.mutation(api.googleSheets.stage, { companyId: bravo.companyId, sourceId, sheetId: 0 }),
      bravo.as.mutation(api.googleSheets.refresh, { companyId: bravo.companyId, sourceId }),
      bravo.as.mutation(api.googleSheets.forget, { companyId: bravo.companyId, sourceId }),
    ])
      expect(await refusal(call)).toMatch(/not found|isn't here|doesn't exist/i);
    expect((await bravo.as.query(api.googleSheets.status, { companyId: bravo.companyId })).sources).toEqual([]);
  });

  it("forgets the chosen spreadsheets on disconnect, and keeps what was imported", async () => {
    const { as, companyId } = await company(t, "owner", "Alpha");
    const { sourceId } = await chosen(t, as, companyId);
    await as.mutation(api.googleSheets.selectWorksheet, { companyId, sourceId, sheetId: 0 });
    await settle(t);
    await as.mutation(api.googleSheets.stage, { companyId, sourceId, sheetId: 0 });
    await settle(t);
    await as.mutation(api.google.disconnect, { companyId, feature: "sheets" });
    const status = await as.query(api.googleSheets.status, { companyId });
    expect(status.state).toBe("disconnected");
    expect(status.sources).toEqual([]);
    expect(status.imports).toHaveLength(1);
    expect(await t.run(async (ctx) => (await ctx.db.query("googleSheetSources").collect()).length)).toBe(0);
  });

  describe("a look at Google whose job died (convex/stuckWork.ts)", () => {
    const source = async (as: As, companyId: Id<"companies">) => (await as.query(api.googleSheets.status, { companyId })).sources[0];

    it("lists the worksheets within half an hour, and asks no more than that", async () => {
      const t = start();
      const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
      await connectSheets(t, as, companyId);
      const calls = fakeGoogle();
      await as.mutation(api.googleSheets.choose, { companyId, spreadsheetId: SHEET, name: "Spring clients.xlsx" });
      await loseJob(t, "googleSheets:inspect");
      expect(await source(as, companyId)).toMatchObject({ status: "checking" });
      await sweepAfter(t, 25 * 60_000);
      expect(await source(as, companyId)).toMatchObject({ status: "ready", worksheets: [{ title: "Clients" }, { title: "Old 'notes'" }] });
      const asked = calls.length;
      await sweepAfter(t, 25 * 60_000);
      expect(calls).toHaveLength(asked);
    });

    it("found with no time of its own, from before that was kept, still ends", async () => {
      const t = start();
      const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
      await connectSheets(t, as, companyId);
      fakeGoogle();
      await as.mutation(api.googleSheets.choose, { companyId, spreadsheetId: SHEET, name: "Spring clients.xlsx" });
      await loseJob(t, "googleSheets:inspect");
      await t.run(async (ctx) => {
        for (const row of await ctx.db.query("googleSheetSources").collect()) await ctx.db.patch(row._id, { askedAt: undefined });
      });
      await sweepAfter(t, 25 * 60_000);
      expect(await source(as, companyId)).toMatchObject({ status: "ready" });
    });

    it("shows the first rows after the preview's job died, and says so when it was found too late", async () => {
      const t = start();
      const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
      const { sourceId } = await chosen(t, as, companyId);
      await as.mutation(api.googleSheets.selectWorksheet, { companyId, sourceId, sheetId: 0 });
      await loseJob(t, "googleSheets:loadPreview");
      expect(await source(as, companyId)).toMatchObject({ previewing: true });
      await sweepAfter(t, 25 * 60_000);
      expect(await source(as, companyId)).toMatchObject({ previewing: false, preview: { sheetId: 0 } });

      await as.mutation(api.googleSheets.selectWorksheet, { companyId, sourceId, sheetId: 7 });
      await loseJob(t, "googleSheets:loadPreview");
      await sweepAfter(t, 3 * 60 * 60_000);
      expect(await source(as, companyId)).toMatchObject({ previewing: false, problem: expect.stringMatching(/Try again/) });
    });
  });
});
