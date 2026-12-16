import { describe, expect, it } from "vitest";

import { rowsToText } from "./extract";
import { isTable, splitTable, tableChunks } from "./table";

const rows = (n: number) => [["Service", "Area", "Price"], ...Array.from({ length: n }, (_, i) => [`Service ${i + 1}`, `Zone ${i % 4}`, `$${100 + i}`])];

describe("spreadsheet rows as passages", () => {
  it("knows rows read from a sheet from other text", () => {
    expect(isTable(rowsToText(rows(2), { title: "Sheet: Prices" }).text)).toBe(true);
    expect(isTable("## Lockouts\nWait 15 minutes.\n- Row 2 is not a table without columns")).toBe(false);
  });

  it("cuts between rows only, and every passage says which sheet and columns it is from", () => {
    const body = rowsToText(rows(120), { title: "Sheet: Prices" }).text;
    const passages = tableChunks("Price list", body);
    expect(passages.length).toBeGreaterThan(3);
    for (const passage of passages) {
      expect(passage.length).toBeLessThanOrEqual(1200);
      expect(passage.startsWith("Price list\nSheet: Prices\nColumns: Service | Area | Price\n- Row ")).toBe(true);
      // No row is cut: every line after the head is a whole row.
      for (const line of passage.split("\n").slice(3)) expect(line).toMatch(/^- Row \d+: Service: Service \d+; Area: Zone \d; Price: \$\d+$/);
    }
    const all = passages.flatMap((p) => p.split("\n").slice(3));
    expect(all).toHaveLength(120);
  });

  it("keeps a note above the table, and names the sheet only when the title doesn't already", () => {
    const passages = tableChunks("Sheet: Prices", `Prices before tax.\n${rowsToText(rows(2), { title: "Sheet: Prices" }).text}`);
    expect(passages[0]).toBe("Sheet: Prices\n\nPrices before tax.");
    expect(passages[1].split("\n").slice(0, 2)).toEqual(["Sheet: Prices", "Columns: Service | Area | Price"]);
  });

  it("splits a sheet too long for one entry into numbered parts that keep the columns", () => {
    const body = rowsToText(rows(2000), {}).text;
    const parts = splitTable({ title: "Sheet: Prices", body }, 20_000);
    expect(parts.length).toBeGreaterThan(2);
    expect(parts.map((p) => p.title)).toEqual(parts.map((_, i) => `Sheet: Prices (part ${i + 1})`));
    for (const part of parts) {
      expect(part.body.length).toBeLessThanOrEqual(20_000);
      expect(part.body.split("\n")[0]).toBe("Columns: Service | Area | Price");
    }
    expect(parts.flatMap((p) => p.body.split("\n").slice(1))).toHaveLength(2000);
    // A sheet that fits stays whole, under its own name.
    expect(splitTable({ title: "Sheet: Prices", body: rowsToText(rows(3), {}).text })).toHaveLength(1);
  });
});
