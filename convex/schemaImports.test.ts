/**
 * The live deploy evaluates convex/schema.ts before anything else, and Convex refuses a schema whose imports reach code it
 * can't load there ("NoImportModuleInSchema: Can't import _deps/… while evaluating schema"). CI never pushes to the live
 * backend, so this test bundles the schema the way Convex does and keeps npm packages other than Convex's own out of it.
 * When it fails, a file reachable from the schema imports a client library (the Anthropic SDK, a webhook library, …):
 * move the small pure function that file needs into a module that imports nothing, as agents/runtime/providerName.ts and
 * lib/ai/claudeRoute.ts do.
 */
import { build } from "esbuild";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("the schema's imports", () => {
  it("load no npm package but convex, and no dynamic import", async () => {
    const result = await build({
      entryPoints: [path.join(__dirname, "schema.ts")],
      bundle: true,
      format: "esm",
      platform: "browser",
      splitting: true,
      outdir: "out",
      write: false,
      metafile: true,
      logLevel: "silent",
    });
    const packages = new Set(
      Object.keys(result.metafile.inputs)
        .filter((input) => input.includes("node_modules/"))
        .map((input) => {
          const parts = input.split("node_modules/").pop()!.split("/");
          return parts[0].startsWith("@") ? `${parts[0]}/${parts[1]}` : parts[0];
        }),
    );
    expect([...packages].sort()).toEqual(["convex"]);
    const dynamic = result.outputFiles.filter((file) => /\bimport\(\s*["']/.test(file.text)).map((file) => path.basename(file.path));
    expect(dynamic).toEqual([]);
  }, 60_000);
});
