/**
 * @vitest-environment edge-runtime
 *
 * The simulated companies side by side in one database (docs/launch/ENTERPRISE_READINESS.md), all working the same day: the
 * same hours, clients with the same name and phone number, and one texting service. Nothing of one may reach another.
 */
import { describe, expect, it } from "vitest";

import { refusal } from "../tests/harness";
import { fillWeek, open, pass, reconcile, strays, underway, WORKLOADS, type Simulation, type Workload } from "../tests/simulationHarness";
import { report, simulated } from "../tests/simulationWeek";
import { api } from "./_generated/api";
import { mockOutbox } from "./lib/messaging/provider";

const world = simulated();
/** A quarter of each company's week, so the five fit in one test. */
const part = (load: Workload): Workload => ({ ...load, cleaners: Math.max(2, Math.round(load.cleaners / 3)), recurring: Math.ceil(load.recurring / 6), oneTime: Math.ceil(load.oneTime / 4), rentals: Math.ceil(load.rentals / 4), offices: Math.ceil(load.offices / 4) });
const SAME_PERSON = "+18575550199";

describe("five companies at once", () => {
  it("keeps each company's clients, crews, messages, money and AI credits its own", async () => {
    const { t, stripe } = world;
    const all: Simulation[] = [];
    for (const [i, load] of [WORKLOADS.startup, WORKLOADS.quarterMillion, WORKLOADS.halfMillion, WORKLOADS.million, { ...WORKLOADS.commercial, cleaners: 9, offices: 24 }].entries()) all.push(await open(t, stripe, part(load), i, 300));
    for (const s of all) await fillWeek(s);
    // One person is a client of all five, and writes to each about something different.
    for (const s of all) {
      const place = await s.client("home", "Dana Whitfield");
      await s.as.mutation(api.customers.update, { companyId: s.companyId, customerId: place.customerId, phone: SAME_PERSON } as never);
      s.places.push({ ...place, phone: SAME_PERSON });
    }
    for (const s of all) await s.staff((n) => n % 9 === 0);
    await Promise.all(all.map((s, i) => s.text(SAME_PERSON, `Please use the side gate, the code is ${4100 + i}.`)));
    await Promise.all(all.flatMap((s) => s.places.slice(0, 4).map((place) => s.text(place.phone, "What time are you coming next week?"))));
    await pass(t, 60 * 60_000, 20 * 60_000);

    for (const [i, s] of all.entries()) {
      const books = await reconcile(s);
      const words = JSON.stringify([await s.rows("inboundMessages"), await s.rows("careRequests"), await s.rows("careEntries"), await s.rows("messages")]);
      expect(words, `${s.load.name} has its own client's words`).toContain(`code is ${4100 + i}`);
      for (let other = 0; other < all.length; other += 1) if (other !== i) expect(words, `${s.load.name} holds what the client told ${all[other]!.load.name}`).not.toContain(`code is ${4100 + other}`);
      // Each owner asks for every other company's records by their real ids.
      const next = all[(i + 1) % all.length]!;
      const theirs = (await next.visits())[0]!;
      expect(await refusal(s.as.query(api.jobs.get, { companyId: s.companyId, jobId: theirs._id }))).toBeTruthy();
      expect(await refusal(s.as.query(api.jobs.list, { companyId: next.companyId, from: 0, to: Date.now() }))).toBeTruthy();
      report({ together: s.load.name, visits: books.jobs.length, messages: books.messages.length, creditsUsed: books.charged });
    }
    expect(await strays(t), "a row that points at another company").toEqual([]);
    expect(await underway(t)).toEqual([]);
    expect(mockOutbox.length).toBeGreaterThan(0);
  }, 300_000);
});
