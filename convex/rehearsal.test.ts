/**
 * The rehearsal helpers (convex/rehearsal.ts) store and read back a marker file, and refuse production.
 *
 * @vitest-environment edge-runtime
 */
import { describe, expect, it } from "vitest";

import { start } from "../tests/harness";
import { internal } from "./_generated/api";

describe("recovery rehearsal helpers", () => {
  it("store a marker that reads back intact", async () => {
    const t = start();
    const { storageId } = await t.action(internal.rehearsal.storeMarker, {});
    expect(await t.action(internal.rehearsal.readMarker, { storageId })).toEqual({ found: true, matches: true });
  });

  it("refuse to run on production", async () => {
    const before = process.env.CONVEX_CLOUD_URL;
    process.env.CONVEX_CLOUD_URL = "https://stoic-gazelle-731.convex.cloud";
    try {
      await expect(start().action(internal.rehearsal.storeMarker, {})).rejects.toThrow(/do not run on production/);
    } finally {
      if (before === undefined) delete process.env.CONVEX_CLOUD_URL;
      else process.env.CONVEX_CLOUD_URL = before;
    }
  });
});
