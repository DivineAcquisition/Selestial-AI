/** The directory loader (docs/prospector/08-five-views.md): where it may write, what it keeps, and that stopping part way loses nothing. No test reads Overture or a backend. */
import { beforeAll, describe, expect, it } from "vitest";

import { destination, load, rules, sorter } from "./load.mjs";

const RELEASE = "2026-12-16.0";
let n = 0;
const record = (name, lat, lng, change = {}) => ({
  id: `00000000-0000-4000-8000-${String((n += 1)).padStart(12, "0")}`,
  confidence: 0.9,
  websites: [`https://${name.toLowerCase().replace(/\W+/g, "-")}.example`],
  phones: ["+15125550100"],
  addresses: [{ freeform: `${n} Test St`, locality: "Austin", postcode: "78701", region: "US-TX", country: "US" }],
  names: { primary: name },
  sources: [{ dataset: "meta", license: "CDLA-Permissive-2.0", update_time: "2026-12-07T00:00:00.000Z" }],
  operating_status: "open",
  basic_category: "dental_clinic",
  taxonomy: { primary: "dental_clinic" },
  bbox: { xmin: lng, ymin: lat },
  ...change,
});

describe("where the loader may write", () => {
  const env = (key, url) => ({ DIRECTORY_CONVEX_DEPLOY_KEY: key, DIRECTORY_CONVEX_URL: url });
  it("writes to a development backend, and to a live one only when it is named", () => {
    expect(destination({}, undefined)).toMatchObject({ refused: expect.stringMatching(/Set DIRECTORY/) });
    expect(destination(env("dev:calm-otter-1|k", "https://calm-otter-1.convex.cloud/"), undefined)).toMatchObject({ name: "calm-otter-1" });
    expect(destination(env("dev:calm-otter-1|k", "https://happy-fox-2.convex.cloud"), undefined)).toMatchObject({ refused: expect.stringMatching(/different backends/) });
    const live = env("prod:happy-fox-2|k", "https://happy-fox-2.convex.cloud");
    expect(destination(live, undefined)).toMatchObject({ refused: expect.stringMatching(/--production happy-fox-2/) });
    expect(destination(live, "another")).toMatchObject({ refused: expect.any(String) });
    expect(destination(live, "happy-fox-2")).toMatchObject({ name: "happy-fox-2" });
  });
});

describe("a load", () => {
  let lib;
  beforeAll(async () => {
    lib = await rules();
  });

  const south = [30.25, -97.75];
  const north = [30.45, -97.75];
  const backend = (areas, failOn) => {
    const log = { put: [], areas: [], finished: null, loads: 0 };
    return {
      log,
      wanted: async () => areas,
      start: async () => ((log.loads += 1), `load-${log.loads}`),
      put: async (_id, places) => void log.put.push(...places),
      finishArea: async (_id, key, counts, regions) => {
        if (key === failOn) throw new Error("the backend stopped answering");
        log.areas.push({ key, counts, regions });
      },
      finish: async (_id, total, problem) => void (log.finished = { ...total, problem: problem ?? null }),
    };
  };
  const area = (at, release = null) => {
    const key = lib.loadAreaOf(at[0], at[1]);
    return { key, box: lib.boxOf(key), release };
  };
  const reading = (records) => ({ ...lib, recordsIn: async function* () { yield records; } });

  it("keeps what the app would show, says why it left the rest, and marks each area", async () => {
    const io = backend([area(south), area(north)]);
    const records = [record("Alder Dental", ...south), record("Birch Dental", ...north), record("Jane Roe, DDS", ...south), record("Shut Dental", ...south, { operating_status: "closed" }), record("Somewhere Else Dental", 40, -80)];
    const done = await load({ io, files: [], release: RELEASE, lib: reading([...records, { ...records[0] }]) });
    expect(io.log.put.map((place) => place.name).sort()).toEqual(["Alder Dental", "Birch Dental"]);
    expect(done).toMatchObject({ areas: 2, kept: 2, received: 5 });
    expect(Object.values(done.rejected).reduce((a, b) => a + b, 0)).toBe(3);
    expect(io.log.areas.map((row) => row.key).sort()).toEqual([area(south).key, area(north).key].sort());
    expect(io.log.finished).toMatchObject({ problem: null });
  });

  it("skips what is already on this release, unless it is told to read it again", async () => {
    const io = backend([area(south, RELEASE)]);
    expect(await load({ io, files: [], release: RELEASE, lib: reading([record("Alder Dental", ...south)]) })).toMatchObject({ areas: 0 });
    expect(io.log.loads).toBe(0);
    expect(await load({ io, files: [], release: RELEASE, again: true, lib: reading([record("Alder Dental", ...south)]) })).toMatchObject({ areas: 1, kept: 1 });
  });

  it("stopped part way, says so and leaves the finished areas finished", async () => {
    const io = backend([area(south), area(north)], area(north).key);
    await expect(load({ io, files: [], release: RELEASE, lib: reading([record("Alder Dental", ...south), record("Birch Dental", ...north)]) })).rejects.toThrow(/stopped answering/);
    expect(io.log.areas.map((row) => row.key)).toEqual([area(south).key]);
    expect(io.log.finished).toMatchObject({ problem: "the backend stopped answering" });
  });

  it("counts only the areas it was asked for", () => {
    const sorted = sorter(lib, [area(south).key]);
    sorted.take([record("Alder Dental", ...south), record("Birch Dental", ...north)]);
    expect(sorted.received).toBe(1);
  });
});
