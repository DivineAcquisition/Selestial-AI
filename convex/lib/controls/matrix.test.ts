import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { matrixCounts, matrixMarkdown } from "./matrix";

const FILE = path.resolve(__dirname, "../../../docs/agents/capability-matrix.md");

describe("the capability matrix", () => {
  it("is the document in the repository, generated from the code", () => {
    const now = matrixMarkdown();
    if (process.env.UPDATE_CAPABILITY_MATRIX === "1") writeFileSync(FILE, now);
    expect(readFileSync(FILE, "utf8")).toBe(now);
  });

  it("has no orphaned takeover, no tool action outside the catalog, and no tool on an unavailable action", () => {
    const counts = matrixCounts();
    expect(counts.orphanedTakeover).toEqual([]);
    expect(counts.toolsOutsideCatalog).toEqual([]);
    expect(counts.toolsOnUnavailable).toEqual([]);
  });
});
