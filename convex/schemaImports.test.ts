/**
 * Convex refuses to deploy a schema whose imports reach a package other than Convex itself ("Can't import _deps/…
 * while evaluating schema"). Anthropic's SDK reached it once through the AI registry (December 10, 2026), which
 * broke every production deploy; this keeps the schema's import graph to Selestial's own files and Convex.
 */
import { build } from "esbuild";
import { describe, expect, it } from "vitest";

describe("the schema's imports", () => {
  it("reach no package but Convex", async () => {
    const result = await build({ entryPoints: ["convex/schema.ts"], bundle: true, platform: "browser", format: "esm", write: false, metafile: true, logLevel: "silent" });
    const packages = new Set(
      Object.keys(result.metafile.inputs)
        .filter((path) => path.includes("node_modules/"))
        .map((path) => path.split("node_modules/").at(-1)!.split("/").slice(0, path.split("node_modules/").at(-1)!.startsWith("@") ? 2 : 1).join("/")),
    );
    expect([...packages]).toEqual(["convex"]);
  }, 60_000);
});
