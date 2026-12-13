import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { eventLogViolations, guardViolations, publicQueryViolations, rawUploadViolations, staffOnlyTableViolations, trustChangeLogViolations, type GuardFile } from "./lib/guard";

function filesUnder(dir: string): GuardFile[] {
  const out: GuardFile[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...filesUnder(full));
    else if (name.endsWith(".ts")) out.push({ path: full, source: readFileSync(full, "utf8") });
  }
  return out;
}

const tree = filesUnder(path.join(process.cwd(), "convex"));

describe("access builder guard", () => {
  it("catches a plain query, mutation or action, however it is imported", () => {
    const cases: GuardFile[] = [
      { path: "convex/open.ts", source: `import { query } from "./_generated/server";\nexport const list = query({ args: {}, handler: async () => [] });\n` },
      { path: "convex/renamed.ts", source: `import { mutation as write } from "./_generated/server";\nexport const save = write({ args: {}, handler: async () => null });\n` },
      { path: "convex/star.ts", source: `import * as server from "./_generated/server";\nexport const run = server.action({ args: {}, handler: async () => null });\n` },
      { path: "convex/generic.ts", source: `import { queryGeneric } from "convex/server";\nexport const list = queryGeneric({ args: {}, handler: async () => [] });\n` },
      { path: "convex/http.ts", source: `import { httpAction } from "./_generated/server";\nexport const hook = httpAction(async () => new Response());\n` },
    ];
    for (const file of cases) expect(guardViolations([file]), file.path).not.toEqual([]);
  });

  it("allows internal functions and type imports", () => {
    expect(
      guardViolations([
        {
          path: "convex/hidden.ts",
          source: `import { internalMutation, type MutationCtx } from "./_generated/server";\nexport const run = internalMutation({ args: {}, handler: async () => null });\n`,
        },
      ]),
    ).toEqual([]);
  });

  it("finds no plain query, mutation or action in convex/", () => {
    expect(tree.length).toBeGreaterThan(10);
    expect(guardViolations(tree)).toEqual([]);
  });
});

describe("event log guard", () => {
  it("catches a direct write to the log and a change to it", () => {
    expect(eventLogViolations([{ path: "convex/jobs.ts", source: `await ctx.db.insert("events", {});` }])).not.toEqual([]);
    expect(eventLogViolations([{ path: "convex/lib/events.ts", source: `await ctx.db.delete(id);` }])).not.toEqual([]);
  });

  it("finds one writer and no changes in convex/", () => {
    expect(eventLogViolations(tree)).toEqual([]);
    expect(trustChangeLogViolations(tree)).toEqual([]);
  });

  it("finds a public read with no sign-in only in the reviewed files", () => {
    expect(publicQueryViolations(tree)).toEqual([]);
  });
});

describe("staff-only support tables", () => {
  it("catches a company function that names staff notes or the staff inbox", () => {
    expect(staffOnlyTableViolations([{ path: "convex/supportRequests.ts", source: `await ctx.db.query("supportNotes").collect();` }])).not.toEqual([]);
    expect(staffOnlyTableViolations([{ path: "convex/lib/notify/compose.ts", source: `ctx.db.query('supportInbox')` }])).not.toEqual([]);
  });

  it("finds them named only by the staff desk, the mail worker and the data-rights plans", () => {
    expect(staffOnlyTableViolations(tree)).toEqual([]);
  });
});

describe("files taken by an id the caller sends", () => {
  it("catches a public function that reads, addresses or deletes a file before taking it", () => {
    const raw = (body: string) => [{ path: "convex/files.ts", source: `export const add = managerMutation({\n  args: {},\n  handler: async (ctx, args) => {\n${body}\n  },\n});\n` }];
    expect(rawUploadViolations(raw(`const meta = await ctx.db.system.get(args.storageId);`))).not.toEqual([]);
    expect(rawUploadViolations(raw(`await ctx.storage.delete(args.storageId);`))).not.toEqual([]);
    expect(rawUploadViolations(raw(`return ctx.storage.getUrl(args.fileId);`))).not.toEqual([]);
    expect(rawUploadViolations(raw(`const meta = await freshUpload(ctx, args.storageId);\nawait ctx.storage.delete(args.storageId);`))).toEqual([]);
    expect(rawUploadViolations(raw(`await requireAdmitted(ctx, { storageId: args.storageId, policy: "photo" });\nawait ctx.storage.delete(args.storageId);`))).toEqual([]);
    // Internal functions are handed ids the backend stored itself.
    expect(rawUploadViolations([{ path: "convex/files.ts", source: `export const save = internalMutation({\n  handler: async (ctx, args) => {\n    await ctx.storage.delete(args.storageId);\n  },\n});\n` }])).toEqual([]);
  });

  it("finds none in convex/", () => {
    expect(rawUploadViolations(tree)).toEqual([]);
  });
});
