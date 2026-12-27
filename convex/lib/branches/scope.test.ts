/** Every kind of company record has been given a place (rules.ts), so a new one is hidden from limited people until someone decides. */
import { describe, expect, it } from "vitest";

import schema from "../../schema";
import { BY, CUSTOM, HIDDEN, HIDDEN_WHOLE, OWN, READABLE, WHOLE, WITHIN } from "./rules";
import { idsWithin, kindOf } from "./scope";

type Validator = { kind: string; fields?: Record<string, unknown>; members?: Validator[]; tableName?: string; element?: Validator };
const fieldsOf = (table: string): Record<string, unknown> => {
  const validator = (schema.tables as unknown as Record<string, { validator: Validator }>)[table]!.validator;
  return validator.kind === "object" ? validator.fields! : Object.assign({}, ...validator.members!.map((row) => row.fields));
};
const company = Object.keys(schema.tables).filter((table) => "companyId" in fieldsOf(table));
const listed = [...Object.keys(BY), ...Object.keys(WITHIN), ...Object.keys(OWN), ...CUSTOM, ...READABLE, ...WHOLE, ...HIDDEN, ...HIDDEN_WHOLE];

describe("where records belong", () => {
  it("covers every table that has a company, once", () => {
    expect(company.filter((table) => !kindOf(table)), "add these to convex/lib/branches/rules.ts").toEqual([]);
    expect(listed.filter((table) => !company.includes(table))).toEqual([]);
    expect(listed.filter((table, index) => listed.indexOf(table) !== index)).toEqual([]);
  });

  it("follows only fields that exist, to records that have a place themselves", () => {
    const idsOf = (field: unknown): string[] => {
      const v = field as Validator;
      return v.kind === "id" ? [v.tableName!] : v.kind === "union" ? v.members!.flatMap(idsOf) : [];
    };
    const placed = new Set(["by", "within", "custom", "own"]);
    for (const [table, fields] of Object.entries(BY))
      for (const field of fields) {
        const targets = idsOf(fieldsOf(table)[field]);
        expect(targets.length, `${table}.${field}`).toBeGreaterThan(0);
        for (const target of targets) expect(placed.has(kindOf(target)!), `${table}.${field} leads to ${target}, which has no place`).toBe(true);
      }
    for (const [table, fields] of Object.entries(WITHIN)) for (const field of fields) expect(fieldsOf(table), `${table}.${field}`).toHaveProperty(field);
    for (const [table, field] of Object.entries(OWN)) expect(fieldsOf(table), `${table}.${field}`).toHaveProperty(field);
  });

  it("never lets a settings list hold what a client or cleaner is owed", () => {
    // A table everyone reads whole must not point at one client, site, visit or cleaner.
    for (const table of [...READABLE, ...WHOLE]) for (const field of ["customerId", "propertyId", "jobId", "cleanerId"]) expect((fieldsOf(table)[field] as Validator | undefined)?.kind === "id", `${table}.${field}`).toBe(false);
  });

  it("finds an id however deep it is", () => {
    const test = "0000000000000000000010001customers";
    const live = "jd7f3k2m9x4c8v1b6n5q0w2e4r6t8y0p";
    expect(idsWithin({ a: [{ b: { c: test } }], d: "not an id", e: 4, f: [live] })).toEqual([test, live]);
  });
});
