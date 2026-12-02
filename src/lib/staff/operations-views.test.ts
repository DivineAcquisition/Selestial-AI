import { describe, expect, it } from "vitest";

import { OPERATIONS_VIEWS, operationsViewFor } from "./operations-views";

describe("Staff › Operations addresses", () => {
  it("knows each view's address and refuses anything else", () => {
    for (const view of OPERATIONS_VIEWS.filter((item) => item.slug !== "")) expect(operationsViewFor(view.slug)).toBe(view.slug);
    expect(operationsViewFor("")).toBeNull();
    expect(operationsViewFor("nope")).toBeNull();
  });

  it("is a plain module the server page can read (not a client component file)", async () => {
    const { readFileSync } = await import("node:fs");
    expect(readFileSync(new URL("./operations-views.ts", import.meta.url), "utf8")).not.toMatch(/^["']use client["']/m);
    const page = readFileSync(new URL("../../app/(product)/staff/operations/[view]/page.tsx", import.meta.url), "utf8");
    expect(page).not.toMatch(/OPERATIONS_VIEWS[^\n]*from "@\/components\/staff\/operations"/);
  });
});
