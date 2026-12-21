/**
 * @vitest-environment edge-runtime
 */
/**
 * Company Knowledge, Phase 3: the whole Google Drive journey. Connect → Select (a folder with a Google Doc, a Google
 * Sheet and a PDF) → Process → Review → Activate → Sync now (unchanged: nothing read again; changed: a new version
 * waits while the approved words keep working) → deleted, unshared, deselected and disconnected: text purged within seconds,
 * entries paused until a person keeps or archives them → shared again: used again. Every Google call is faked.
 */
import { strToU8, zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import { SCOPE } from "./lib/google/features";
import { retrieve } from "./lib/knowledge/retrieve";

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 7)));
const ENV = { GOOGLE_CLIENT_ID: "client-id.apps.test", GOOGLE_CLIENT_SECRET: "client-secret-not-real", MAILBOX_TOKEN_KEY: KEY, CONVEX_SITE_URL: "https://deployment.convex.site.test", APP_ORIGIN: "https://app.selestial.test" };
const b64url = (value: object) => btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const FOLDER = "application/vnd.google-apps.folder";
const DOC = "application/vnd.google-apps.document";
const SHEET = "application/vnd.google-apps.spreadsheet";

function xlsx(rows: string[][]): Uint8Array {
  const strings: string[] = [];
  const at = (s: string) => (strings.includes(s) ? strings.indexOf(s) : strings.push(s) - 1);
  const xml = rows.map((row, r) => `<row r="${r + 1}">${row.map((cell, c) => `<c r="${String.fromCharCode(65 + c)}${r + 1}" t="s"><v>${at(cell)}</v></c>`).join("")}</row>`).join("");
  return zipSync({
    "xl/workbook.xml": strToU8('<workbook><sheets><sheet name="Add-ons" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    "xl/_rels/workbook.xml.rels": strToU8('<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
    "xl/worksheets/sheet1.xml": strToU8(`<worksheet><sheetData>${xml}</sheetData></worksheet>`),
    "xl/sharedStrings.xml": strToU8(`<sst>${strings.map((s) => `<si><t>${s}</t></si>`).join("")}</sst>`),
  });
}

type FakeFile = { name: string; mimeType: string; version: string; body: () => Uint8Array | string; gone?: "deleted" | "forbidden" };
let drive: Record<string, FakeFile> = {};
let folderKids: string[] = [];
let calls: string[] = [];

function fakeGoogle() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
      if (url.includes("oauth2.googleapis.com/token")) return json({ access_token: "access-1", refresh_token: "refresh-1", scope: `openid email ${SCOPE.driveFile}`, expires_in: 3600, id_token: `${b64url({ alg: "none" })}.${b64url({ sub: "sub-1", email: "owner@alpha.test" })}.sig` });
      if (url.includes("/drive/v3/files?q=")) {
        const files = folderKids.filter((id) => drive[id] && drive[id].gone !== "deleted").map((id) => ({ id, name: drive[id].name, mimeType: drive[id].mimeType, version: drive[id].version, modifiedTime: `2026-12-0${drive[id].version}T00:00:00Z`, capabilities: { canDownload: true } }));
        return json({ files });
      }
      const id = /\/drive\/v3\/files\/([^/?]+)/.exec(url)?.[1];
      if (id === "folder-handbook") return json({ id, name: "Handbook", mimeType: FOLDER });
      const file = id ? drive[id] : undefined;
      if (!file || file.gone === "deleted") return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
      if (file.gone === "forbidden") return new Response(JSON.stringify({ error: { code: 403 } }), { status: 403 });
      if (url.includes("/export") || url.includes("alt=media")) return new Response(file.body() as BodyInit, { status: 200 });
      return json({ id, name: file.name, mimeType: file.mimeType, version: file.version, modifiedTime: `2026-12-0${file.version}T00:00:00Z`, capabilities: { canDownload: true } });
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
  return jobs.length;
}

async function journey() {
  const t = start();
  const owner = await company(t, "owner-d", "Drive Cleaning");
  const managerAs = await addMember(t, owner.as, owner.companyId, "manager-d", "manager");
  await owner.as.mutation(api.knowledgeBase.start, { companyId: owner.companyId });
  // Connect
  fakeGoogle();
  const { url } = await owner.as.mutation(api.google.startConnect, { companyId: owner.companyId, feature: "drive" });
  const response = await t.fetch(`/oauth/google/callback?state=${encodeURIComponent(new URL(url).searchParams.get("state")!)}&code=c`, { method: "GET" });
  await owner.as.mutation(api.google.confirmConnect, { companyId: owner.companyId, token: new URL(response.headers.get("location")!).searchParams.get("pending")! });
  // Select: a folder holding a policy Doc, a price Sheet and a scanned PDF.
  drive = {
    "doc-policies-01": { name: "Policies", mimeType: DOC, version: "1", body: () => "## Lockouts\nIf nobody is home, wait 15 minutes, call twice, then leave a note.\n\n## Supplies\nWe bring all supplies and equipment." },
    "sheet-addons-01": { name: "Add-ons", mimeType: SHEET, version: "1", body: () => xlsx([["Add-on", "Minutes"], ["Inside oven", "30"]]) },
    "pdf-scan-000001": { name: "Training scan.pdf", mimeType: "application/pdf", version: "1", body: () => "%PDF-1.7 << /Type /Pages /Count 3 >>" },
  };
  folderKids = Object.keys(drive);
  const resourceId = await owner.as.mutation(api.google.addResource, { companyId: owner.companyId, kind: "drive_source", externalId: "folder-handbook", label: "Handbook", detail: FOLDER });
  // Process: the choice is checked, then read.
  await t.action(internal.googleWork.verifyResource, { resourceId });
  await runImports(t);
  return { t, owner, managerAs, resourceId };
}

const sources = async (s: Awaited<ReturnType<typeof journey>>) => (await s.managerAs.query(api.knowledgeSources.list, { companyId: s.owner.companyId })).sources;
const byLabel = async (s: Awaited<ReturnType<typeof journey>>, label: string) => (await sources(s)).find((x) => x.label === label)!;
/** What an Owner's Chat may retrieve now: approved, unpaused words only. */
const find = async (s: Awaited<ReturnType<typeof journey>>, query: string) =>
  s.t.run(async (ctx) => {
    const owner = (await ctx.db.query("members").collect()).find((m) => m.companyId === s.owner.companyId && m.role === "owner")!;
    return retrieve(ctx, { companyId: s.owner.companyId, reader: { kind: "member", role: "owner", memberId: owner._id }, query, now: Date.now() });
  });

describe("Google Drive as a knowledge source", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
    drive = {};
    folderKids = [];
    calls = [];
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("connects, reads what was picked, and nothing reaches agents before approval", async () => {
    const s = await journey();
    const doc = await byLabel(s, "Policies");
    const sheet = await byLabel(s, "Add-ons");
    const pdf = await byLabel(s, "Training scan.pdf");
    expect(doc).toMatchObject({ status: "ready", method: "Google Doc" });
    expect(sheet).toMatchObject({ status: "ready", method: "Google Sheet" });
    // A PDF in Drive waits for the same go-ahead and credits as an upload.
    expect(pdf).toMatchObject({ status: "awaiting_confirmation", extraction: expect.objectContaining({ credits: 1, pages: 3 }) });
    // Docs came as Markdown (headings kept); Sheets as every sheet with its columns; all with supportsAllDrives.
    expect(calls.some((u) => u.includes("/export?mimeType=text%2Fmarkdown") && u.includes("supportsAllDrives=true"))).toBe(true);
    expect(calls.some((u) => u.includes("/export?mimeType=application%2Fvnd.openxmlformats-officedocument.spreadsheetml.sheet"))).toBe(true);
    const detail = await s.managerAs.query(api.knowledgeSources.source, { companyId: s.owner.companyId, sourceId: sheet.id });
    expect(detail.text).toContain("- Row 2: Add-on: Inside oven; Minutes: 30");
    // The old path kept raw text for Chat and proposed it unreviewed. Neither happens now.
    expect(await s.t.run(async (ctx) => (await ctx.db.query("googleDriveTexts").collect()).length)).toBe(0);
    expect(await s.t.run(async (ctx) => (await ctx.db.query("companyKnowledge").collect()).filter((k) => k.status === "proposed").length)).toBe(0);
    expect((await find(s, "nobody home lockout")).passages).toEqual([]);
    // The Integrations card lists file names only.
    expect((await s.owner.as.query(api.googleDrive.sources, { companyId: s.owner.companyId }))[0].files.map((f) => f.name).sort()).toEqual(["Add-ons", "Policies", "Training scan.pdf"]);
  });

  it("reviews, activates, skips unchanged files, and keeps approved words until a change is approved", async () => {
    const s = await journey();
    const doc = await byLabel(s, "Policies");
    await s.managerAs.mutation(api.knowledgeSources.draft, { companyId: s.owner.companyId, sourceId: doc.id, how: "plain" });
    const made = (await s.managerAs.query(api.knowledgeSources.source, { companyId: s.owner.companyId, sourceId: doc.id })).entries;
    expect(made.map((e) => e.title).sort()).toEqual(["Lockouts", "Supplies"]);
    const lockouts = made.find((e) => e.title === "Lockouts")!;
    // Activate: a Manager approves.
    await s.managerAs.mutation(api.knowledgeBase.approve, { companyId: s.owner.companyId, entryId: lockouts.id, version: 1 });
    expect((await find(s, "nobody home lockout")).passages[0]).toMatchObject({ title: "Lockouts", sourceLabel: "Policies" });

    // Sync now with nothing changed: nothing is downloaded again.
    calls = [];
    await s.managerAs.mutation(api.knowledgeDrive.syncNow, { companyId: s.owner.companyId });
    await runImports(s.t);
    expect(calls.some((u) => u.includes("/export") || u.includes("alt=media"))).toBe(false);

    // The Doc changes in Drive: a new version waits for review; agents keep the approved words.
    drive["doc-policies-01"] = { ...drive["doc-policies-01"], version: "2", body: () => "## Lockouts\nIf nobody is home, wait 20 minutes, call twice, then leave a note.\n\n## Supplies\nWe bring all supplies and equipment." };
    vi.setSystemTime(NOW + 5 * 60_000);
    await s.managerAs.mutation(api.knowledgeDrive.syncNow, { companyId: s.owner.companyId });
    await runImports(s.t);
    const entry = await s.managerAs.query(api.knowledgeBase.entry, { companyId: s.owner.companyId, entryId: lockouts.id });
    expect(entry.state.key).toBe("changes");
    expect(entry.live!.body).toContain("15 minutes");
    expect(entry.working!.body).toContain("20 minutes");
    expect((await find(s, "nobody home lockout")).passages[0].text).toContain("15 minutes");
    const reviews = await s.managerAs.query(api.knowledgeBase.reviews, { companyId: s.owner.companyId });
    expect(reviews.find((r) => r.entry?.id === lockouts.id)).toMatchObject({ kind: "revision" });
    // Only the changed section became a new version; the unchanged one was left as it was.
    const supplies = made.find((e) => e.title === "Supplies")!;
    expect((await s.managerAs.query(api.knowledgeBase.entry, { companyId: s.owner.companyId, entryId: supplies.id })).versions).toHaveLength(1);
    await s.managerAs.mutation(api.knowledgeBase.approve, { companyId: s.owner.companyId, entryId: lockouts.id, version: entry.working!.version });
    expect((await find(s, "nobody home lockout")).passages[0].text).toContain("20 minutes");
  });

  it("is read again every day on its own: free changes happen, paid ones wait in Needs review for a go-ahead", async () => {
    const s = await journey();
    const companyId = s.owner.companyId;
    const goAheads = async () => (await s.managerAs.query(api.knowledgeBase.reviews, { companyId, kind: "source_changed" })).filter((r) => r.status === "open");
    // The scanned PDF waits for a go-ahead in Needs review too, with its cost, since nobody watched it being read.
    expect(await goAheads()).toMatchObject([{ source: { label: "Training scan.pdf" }, detail: { needs: "reading", credits: 1 }, can: { approve: true, resolve: true } }]);

    const doc = await byLabel(s, "Policies");
    await s.managerAs.mutation(api.knowledgeSources.draft, { companyId, sourceId: doc.id, how: "plain" });
    const sheet = await byLabel(s, "Add-ons");
    await s.managerAs.mutation(api.knowledgeSources.draft, { companyId, sourceId: sheet.id, how: "plain" });
    // The Sheet's drafts were organized by Selestial (a paid draft): its changes need a go-ahead.
    await s.t.run(async (ctx) => {
      for (const x of await ctx.db.query("knowledgeExtractions").collect()) if (x.sourceId === sheet.id && x.status === "ready") await ctx.db.patch(x._id, { drafted: "selestial" });
    });

    // A day later both files changed in Drive. Nobody presses Sync now.
    drive["doc-policies-01"] = { ...drive["doc-policies-01"], version: "2", body: () => "## Lockouts\nIf nobody is home, wait 20 minutes, call twice, then leave a note.\n\n## Supplies\nWe bring all supplies and equipment." };
    drive["sheet-addons-01"] = { ...drive["sheet-addons-01"], version: "2", body: () => xlsx([["Add-on", "Minutes"], ["Inside oven", "45"]]) };
    vi.setSystemTime(NOW + 86_400_000);
    await s.t.mutation(internal.knowledgeMaintenance.company, { companyId });
    // Run again the same day: nothing is queued twice.
    await s.t.mutation(internal.knowledgeMaintenance.company, { companyId });
    expect(await runImports(s.t)).toBe(1);

    // Free: the hand-split Doc's changed section became a new version for review by itself.
    const lockouts = (await s.managerAs.query(api.knowledgeSources.source, { companyId, sourceId: doc.id })).entries.find((e) => e.title === "Lockouts")!;
    expect((await s.managerAs.query(api.knowledgeBase.entry, { companyId, entryId: lockouts.id })).working!.body).toContain("20 minutes");
    // Paid: drafting the Sheet's changes waits, with its cost, and nothing was charged.
    const waiting = await goAheads();
    expect(waiting.map((r) => [r.source?.label, r.detail.kind === "source_changed" ? r.detail.needs : null]).sort()).toEqual([["Add-ons", "drafting"], ["Training scan.pdf", "reading"]]);
    expect(await s.t.run(async (ctx) => (await ctx.db.query("aiExecutions").collect()).length)).toBe(0);
    // Splitting it by hand is free and settles the item.
    await s.managerAs.mutation(api.knowledgeSources.draft, { companyId, sourceId: sheet.id, how: "plain" });
    expect((await goAheads()).map((r) => r.source?.label)).toEqual(["Training scan.pdf"]);
    // "Not now" leaves the PDF unread and closes the item.
    await s.managerAs.mutation(api.knowledgeBase.resolveReview, { companyId, reviewId: (await goAheads())[0].id, outcome: "dismissed", note: "Not now." });
    expect(await goAheads()).toHaveLength(0);
    expect((await byLabel(s, "Training scan.pdf")).status).toBe("awaiting_confirmation");
  });

  it("isn't read on its own for a company whose systems stopped for an unpaid plan", async () => {
    const s = await journey();
    await s.t.run((ctx) => ctx.db.patch(s.owner.companyId, { billingLockedAt: NOW, billingStoppedAt: NOW }));
    vi.setSystemTime(NOW + 86_400_000);
    const done = await s.t.mutation(internal.knowledgeMaintenance.company, { companyId: s.owner.companyId });
    expect(done.reread).toEqual({ drive: 0, web: 0, calls: 0 });
    expect(await runImports(s.t)).toBe(0);
  });

  it("stops using a deleted file at once, purges what was read, and uses it again when it is back", async () => {
    const s = await journey();
    const doc = await byLabel(s, "Policies");
    await s.managerAs.mutation(api.knowledgeSources.draft, { companyId: s.owner.companyId, sourceId: doc.id, how: "plain" });
    const lockouts = (await s.managerAs.query(api.knowledgeSources.source, { companyId: s.owner.companyId, sourceId: doc.id })).entries.find((e) => e.title === "Lockouts")!;
    await s.owner.as.mutation(api.knowledgeBase.approve, { companyId: s.owner.companyId, entryId: lockouts.id, version: 1 });

    // Deleted in Drive: it leaves the folder listing.
    drive["doc-policies-01"].gone = "deleted";
    vi.setSystemTime(NOW + 5 * 60_000);
    await s.managerAs.mutation(api.knowledgeDrive.syncNow, { companyId: s.owner.companyId });
    await runImports(s.t);
    expect((await find(s, "nobody home lockout")).passages).toEqual([]);
    const texts = await s.t.run(async (ctx) => (await ctx.db.query("knowledgeExtractions").collect()).filter((x) => x.sourceId === doc.id && x.text !== undefined));
    expect(texts).toEqual([]);
    const held = await s.managerAs.query(api.knowledgeBase.entry, { companyId: s.owner.companyId, entryId: lockouts.id });
    expect(held.state.key).toBe("paused");
    expect((await s.managerAs.query(api.knowledgeBase.reviews, { companyId: s.owner.companyId })).find((r) => r.entry?.id === lockouts.id)).toMatchObject({ kind: "source_lost" });

    // Restored from the trash: read again, and the paused entry is used again.
    drive["doc-policies-01"].gone = undefined;
    vi.setSystemTime(NOW + 10 * 60_000);
    await s.managerAs.mutation(api.knowledgeDrive.syncNow, { companyId: s.owner.companyId });
    await runImports(s.t);
    expect((await s.managerAs.query(api.knowledgeBase.entry, { companyId: s.owner.companyId, entryId: lockouts.id })).state.key).toBe("approved");
    expect((await find(s, "nobody home lockout")).passages[0]).toMatchObject({ title: "Lockouts" });
  });

  it("stops everything from Drive when the folder is unshared, deselected or Drive is disconnected", async () => {
    const s = await journey();
    const doc = await byLabel(s, "Policies");
    await s.managerAs.mutation(api.knowledgeSources.draft, { companyId: s.owner.companyId, sourceId: doc.id, how: "plain" });
    const lockouts = (await s.managerAs.query(api.knowledgeSources.source, { companyId: s.owner.companyId, sourceId: doc.id })).entries.find((e) => e.title === "Lockouts")!;
    await s.owner.as.mutation(api.knowledgeBase.approve, { companyId: s.owner.companyId, entryId: lockouts.id, version: 1 });

    // Disconnect: every Drive source stops and its text goes; the PDF waiting for a go-ahead is deleted too.
    await s.owner.as.mutation(api.google.disconnect, { companyId: s.owner.companyId, feature: "drive" });
    await settle(s.t);
    const after = await sources(s);
    expect(after.every((x) => x.status === "disconnected")).toBe(true);
    expect((await find(s, "nobody home lockout")).passages).toEqual([]);
    expect(await s.t.run(async (ctx) => (await ctx.db.query("knowledgeExtractions").collect()).filter((x) => x.text !== undefined).length)).toBe(0);
    expect(await s.t.run(async (ctx) => (await ctx.db.query("knowledgeSources").collect()).filter((x) => x.storageId !== undefined).length)).toBe(0);
    // A person can keep the paused entry as Selestial's own copy.
    await s.owner.as.mutation(api.knowledgeBase.keep, { companyId: s.owner.companyId, entryId: lockouts.id });
    expect((await find(s, "nobody home lockout")).passages[0]).toMatchObject({ title: "Lockouts" });
  });

  it("stops every Drive source on disconnect, however many, a page at a time", async () => {
    const s = await journey();
    const doc = await byLabel(s, "Policies");
    await s.t.run(async (ctx) => {
      const { _id, _creationTime, ...source } = (await ctx.db.get(doc.id))!;
      void _id;
      void _creationTime;
      for (let i = 0; i < 450; i += 1) await ctx.db.insert("knowledgeSources", { ...source, label: `Policies ${i}`, storageId: undefined });
    });
    await s.owner.as.mutation(api.google.disconnect, { companyId: s.owner.companyId, feature: "drive" });
    await settle(s.t);
    const left = await s.t.run(async (ctx) => (await ctx.db.query("knowledgeSources").collect()).filter((x) => x.kind === "drive" && x.status !== "disconnected").length);
    expect(left).toBe(0);
  });

  it("stops a file when its folder choice is removed, and when access to one file is lost", async () => {
    const s = await journey();
    const sheet = await byLabel(s, "Add-ons");
    drive["sheet-addons-01"].gone = "forbidden";
    // Only the one file is unshared: it is listed but can't be opened.
    folderKids = ["doc-policies-01", "sheet-addons-01", "pdf-scan-000001"];
    drive["sheet-addons-01"] = { ...drive["sheet-addons-01"], version: "2" };
    vi.setSystemTime(NOW + 5 * 60_000);
    await s.managerAs.mutation(api.knowledgeDrive.syncNow, { companyId: s.owner.companyId });
    await runImports(s.t);
    expect((await sources(s)).find((x) => x.id === sheet.id)).toMatchObject({ status: "access_lost" });
    expect(await s.t.run(async (ctx) => (await ctx.db.query("knowledgeExtractions").collect()).filter((x) => x.sourceId === sheet.id && x.text !== undefined))).toEqual([]);
    // Removing the folder in Settings stops the rest.
    await s.owner.as.mutation(api.google.removeResource, { companyId: s.owner.companyId, resourceId: s.resourceId });
    await settle(s.t);
    expect((await sources(s)).length).toBe(0);
  });

  it("puts a trusted folder's free drafts live at once, while paid reading still waits for a go-ahead", async () => {
    const s = await journey();
    const companyId = s.owner.companyId;
    await s.owner.as.mutation(api.knowledgeDrive.setTrusted, { companyId, resourceId: s.resourceId, trusted: true });
    await settle(s.t);
    // The Doc and the Sheet were split by headings (free) and approved in the Owner's name.
    expect((await find(s, "nobody home lockout")).passages[0]).toMatchObject({ title: "Lockouts", sourceLabel: "Policies" });
    expect((await find(s, "inside oven minutes")).passages[0]).toMatchObject({ title: "Sheet: Add-ons", kind: "reference" });
    // Trust never spends credits: the scanned PDF still waits in Needs review for a person's go-ahead.
    expect((await byLabel(s, "Training scan.pdf")).status).toBe("awaiting_confirmation");
    expect(await s.t.run(async (ctx) => (await ctx.db.query("aiExecutions").collect()).length)).toBe(0);
    expect((await s.managerAs.query(api.knowledgeDrive.overview, { companyId }))!.choices[0]).toMatchObject({ trusted: true, from: "drive", folder: true });
    // An unfinished template line is never approved for the Owner, trusted or not.
    drive["doc-policies-01"] = { ...drive["doc-policies-01"], version: "2", body: () => "## Lockouts\nWait [FILL IN] minutes, call twice, then leave a note.\n\n## Supplies\nWe bring all supplies and equipment." };
    vi.setSystemTime(NOW + 5 * 60_000);
    await s.managerAs.mutation(api.knowledgeDrive.syncNow, { companyId });
    await runImports(s.t);
    expect((await find(s, "nobody home lockout")).passages[0].text).toContain("15 minutes");
    const lockouts = (await s.managerAs.query(api.knowledgeSources.source, { companyId, sourceId: (await byLabel(s, "Policies")).id })).entries.find((e) => e.title === "Lockouts")!;
    expect((await s.managerAs.query(api.knowledgeBase.entry, { companyId, entryId: lockouts.id })).state.key).toBe("changes");
  });

  it("lets only Owners and Managers sync, and never shows Drive sources to Office", async () => {
    const s = await journey();
    const office = await addMember(s.t, s.owner.as, s.owner.companyId, "office-d", "office");
    expect(await office.query(api.knowledgeDrive.overview, { companyId: s.owner.companyId })).toBeNull();
    expect((await office.query(api.knowledgeSources.list, { companyId: s.owner.companyId })).sources).toEqual([]);
    await expect(office.mutation(api.knowledgeDrive.syncNow, { companyId: s.owner.companyId })).rejects.toThrow();
    expect(await s.managerAs.query(api.knowledgeDrive.overview, { companyId: s.owner.companyId })).toMatchObject({ connected: true, canChoose: false, choices: [expect.objectContaining({ label: "Handbook", folder: true, files: 3 })] });
  });
});
