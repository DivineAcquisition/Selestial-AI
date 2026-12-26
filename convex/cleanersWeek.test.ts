/**
 * @vitest-environment edge-runtime
 *
 * The week board: one answer per person per day, from the same records as "who is free". Free is what someone gave less
 * time away and work held; a day with no hours is never free; a clash says why; and nobody's week leaves their company.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, HOUR, JOB_END, JOB_START, legacyCompany, NOW, refusal, seedVisit, start } from "../tests/harness";
import { api } from "./_generated/api";
import { conflictsOf, type Commitment } from "./lib/cleaners/attention";
import { dayAnswer, openHours } from "./lib/cleaners/week";
import { NOT_FOUND } from "./lib/errors";

const span = (from: number, to: number) => ({ startsAt: from * HOUR, endsAt: to * HOUR });
const day = span(0, 24);
const visit = (from: number, to: number, status: "accepted" | "offered" = "accepted", id = `${from}`): Commitment => ({ jobId: `j${id}`, assignmentId: `a${id}`, label: `Visit ${id}`, status, ...span(from, to) });
const answer = (over: Partial<Parameters<typeof dayAnswer>[0]> = {}) => dayAnswer({ day, hours: [span(8, 17)], extraAvailable: [], absences: [], held: [], conflicts: [], ...over });

describe("one day", () => {
  it("joins hours that touch and takes out what is taken", () => {
    expect(openHours([span(8, 12), span(12, 17)], [span(10, 11)])).toEqual([span(8, 10), span(11, 17)]);
    expect(openHours([span(8, 12)], [span(7, 13)])).toEqual([]);
    expect(openHours([span(8, 12)], [span(12, 13)])).toEqual([span(8, 12)]);
  });

  it("is free only with hours given, and says which are left", () => {
    expect(answer()).toMatchObject({ state: "free", open: [span(8, 17)], visits: [], clash: null });
    expect(answer({ hours: [] })).toMatchObject({ state: "off", open: [] });
    // Hours added for that one date count, cut to the day.
    expect(answer({ hours: [], extraAvailable: [span(20, 26)] })).toMatchObject({ state: "free", open: [span(20, 24)] });
  });

  it("is away when time away takes every hour, and still free when some are left", () => {
    expect(answer({ absences: [{ kind: "time_off", span: span(0, 24) }] })).toMatchObject({ state: "away", open: [] });
    expect(answer({ absences: [{ kind: "time_off", span: span(8, 12) }] })).toMatchObject({ state: "free", open: [span(12, 17)] });
  });

  it("is working once a visit is accepted and asked while an offer waits, with the rest of the day still open", () => {
    expect(answer({ held: [visit(9, 13), visit(14, 15, "offered")] })).toMatchObject({ state: "working", open: [span(8, 9), span(13, 14), span(15, 17)] });
    expect(answer({ held: [visit(9, 13, "offered")] })).toMatchObject({ state: "asked", visits: [{ jobId: "j9", status: "offered" }] });
    // Overnight work is on the evening it starts, not the morning it ends.
    expect(answer({ held: [visit(-3, 2)] }).visits).toEqual([]);
  });

  it("is a clash when accepted visits overlap, and says why", () => {
    const held = [visit(9, 12), visit(11, 13)];
    const conflicts = conflictsOf({ commitments: held, absences: [], windows: [], timezone: "UTC" });
    expect(answer({ held, conflicts })).toMatchObject({ state: "clash", clash: { jobId: "j11", reason: expect.stringContaining("overlaps another accepted job") } });
  });
});

describe("the week", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("covers seven days from the day asked for, active people only, and says who isn't ready", async () => {
    const t = start();
    const { as, companyId } = await legacyCompany(t, "owner-1", "Alpha Cleaning");
    const { cleanerId, jobId } = await seedVisit(as, companyId);
    // Rosa works Tuesdays, 8 to 5. Monday first, so Tuesday is the second day.
    const before = await as.query(api.workforce.week, { companyId, from: NOW, asOf: NOW });
    expect(before.days).toHaveLength(7);
    expect(before.rows.map((row) => row.name)).toEqual(["Rosa"]);
    expect(before.rows[0].days.map((row) => row.state)).toEqual(["off", "free", "off", "off", "off", "off", "off"]);

    const assignmentId = await as.mutation(api.assignments.offer, { companyId, jobId, cleanerId, respondBy: NOW + HOUR, payCents: 7200 });
    expect((await as.query(api.workforce.week, { companyId, from: NOW, asOf: NOW })).rows[0].days[1].state).toBe("asked");
    await as.mutation(api.assignments.recordAnswer, { companyId, assignmentId, answer: "accepted" });
    const after = await as.query(api.workforce.week, { companyId, from: NOW, asOf: NOW });
    expect(after.rows[0].days[1]).toMatchObject({ state: "working", visits: [{ jobId, startsAt: JOB_START, endsAt: JOB_END, status: "accepted" }] });
    expect(after.rows[0].days[1].open.length).toBeGreaterThan(0);

    // Someone still onboarding isn't on the board; everyone in the office may read it, and it carries no pay.
    await as.mutation(api.workforce.add, { companyId, person: { name: "Lena Voss", engagement: "contractor", phone: "+15125550102" } });
    const office = await addMember(t, as, companyId, "office-1", "office");
    const seen = await office.query(api.workforce.week, { companyId, from: NOW, asOf: NOW });
    expect(seen.rows.map((row) => row.name)).toEqual(["Rosa"]);
    expect(JSON.stringify(seen)).not.toMatch(/pay|cents/i);

    const { as: other } = await legacyCompany(t, "owner-2", "Beta Cleaning");
    expect(await refusal(other.query(api.workforce.week, { companyId, from: NOW, asOf: NOW }))).toBe(NOT_FOUND);
  });
});
