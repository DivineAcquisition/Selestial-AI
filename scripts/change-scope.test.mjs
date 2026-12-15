import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize, relative } from "node:path";
import { describe, expect, it } from "vitest";

import { classify, classifyPath, DOCS_READ_BY_CODE, JOBS, needsBuild, parseNameStatus, planFor, summaryMarkdown } from "./change-scope.mjs";

const category = (...paths) => classify(paths).category;

describe("one path", () => {
  it.each([
    ["docs/foundation/06-deployments.md", "docs"],
    ["docs/launch/images/flow.png", "docs"],
    ["README.md", "docs"],
    ["AGENTS.md", "docs"],
    ["tutorials/notes/setup.md", "docs"],
    ["tutorials/media/clip.mp4", "docs"],
    [".env.local.example", "docs"],
    ["src/components/marketing/hero.tsx", "frontend"],
    ["src/lib/docs/content.md", "frontend"],
    ["public/images/logo.svg", "frontend"],
    ["tests/interaction/run.mjs", "frontend"],
    ["convex/leads.ts", "backend"],
    ["tests/backend/journeys.mjs", "backend"],
    ["tests/fakeClock.ts", "backend"],
  ])("%s is %s", (path, expected) => {
    expect(classifyPath(path).category).toBe(expected);
  });

  it.each([
    "package.json",
    "package-lock.json",
    "next.config.ts",
    "vercel.json",
    "tsconfig.json",
    "convex/tsconfig.json",
    "vitest.config.ts",
    ".github/workflows/ci.yml",
    "scripts/build.mjs",
    "billing/catalog.ts",
    "convex/schema.ts",
    "convex/_generated/api.d.ts",
    "convex/agents/run.ts",
    "convex/billing.ts",
    "convex/lib/sms/send.ts",
    "convex/lib/email/resend.ts",
    "convex/http.ts",
    "convex/crons.ts",
    "convex/migrations/2026_backfill.ts",
    "src/proxy.ts",
    "src/lib/auth/session.ts",
    "src/app/api/webhooks/route.ts",
    "src/app/(app)/sign-in/page.tsx",
    "src/components/app/billing/plan-card.tsx",
    "tests/networkGuard.ts",
    "tutorials/scripts/lib.mjs",
    "tutorials/player.html",
    "docs/billing/07-plan-simulation.md",
    "docs/operations/11-disaster-recovery.md",
    "Dockerfile",
    "some-new-top-level-folder/thing.ts",
    "",
  ])("%s is critical", (path) => {
    expect(classifyPath(path).category).toBe("critical");
  });
});

describe("a whole change", () => {
  it("docs only", () => {
    expect(category("docs/a.md", "README.md")).toBe("docs");
  });
  it("frontend only", () => {
    expect(category("src/components/marketing/hero.tsx", "public/x.svg")).toBe("frontend");
  });
  it("backend only", () => {
    expect(category("convex/leads.ts")).toBe("backend");
  });
  it("mixed frontend and backend gets everything the backend gets", () => {
    expect(category("src/components/marketing/hero.tsx", "convex/leads.ts", "docs/a.md")).toBe("backend");
  });
  it("a dependency change is critical whatever comes with it", () => {
    expect(category("docs/a.md", "package-lock.json")).toBe("critical");
  });
  it("a rename counts under both paths: moving a file out of docs is not docs", () => {
    const changes = parseNameStatus(["R090", "docs/example.ts.md", "convex/example.ts", ""].join("\0"));
    expect(changes).toEqual([{ status: "R", oldPath: "docs/example.ts.md", path: "convex/example.ts" }]);
    expect(classify(changes).category).toBe("backend");
    expect(classify(parseNameStatus(["R100", "src/lib/auth/x.ts", "docs/x.md", ""].join("\0"))).category).toBe("critical");
  });
  it("a deletion counts like an edit", () => {
    expect(classify(parseNameStatus(["D", "convex/schema.ts", ""].join("\0"))).category).toBe("critical");
    expect(classify(parseNameStatus(["D", "docs/old.md", ""].join("\0"))).category).toBe("docs");
  });
  it("parses modifications, additions, copies and paths with spaces", () => {
    const output = ["M", "src/a b.tsx", "A", "docs/new.md", "C075", "convex/x.ts", "convex/y.ts", ""].join("\0");
    expect(parseNameStatus(output)).toEqual([
      { status: "M", path: "src/a b.tsx" },
      { status: "A", path: "docs/new.md" },
      { status: "C", oldPath: "convex/x.ts", path: "convex/y.ts" },
    ]);
  });
  it("a diff that could not be read (missing history, shallow clone, unknown base) is critical", () => {
    const unknown = classify(null);
    expect(unknown).toMatchObject({ category: "critical", known: false });
    expect(planFor(unknown, "scoped").skipped).toEqual({});
  });
  it("an empty diff is critical, never 'nothing changed'", () => {
    expect(classify([])).toMatchObject({ category: "critical", known: true });
    expect(needsBuild(classify([])).build).toBe(true);
  });
});

describe("the CI plan", () => {
  const everything = Object.fromEntries(JOBS.map((job) => [job, true]));

  it("runs everything on main and manual runs, whatever changed", () => {
    for (const paths of [["docs/a.md"], ["src/components/marketing/hero.tsx"], ["convex/leads.ts"]]) {
      expect(planFor(classify(paths), "full")).toEqual({ run: everything, skipped: {} });
    }
  });
  it("skips every check for a docs-only pull request, with a reason for each", () => {
    const plan = planFor(classify(["docs/a.md"]), "scoped");
    expect(Object.values(plan.run).every((run) => run === false)).toBe(true);
    for (const job of JOBS) expect(plan.skipped[job]).toMatch(/documentation only/);
  });
  it("skips only the backend's type check for a frontend-only pull request", () => {
    const plan = planFor(classify(["src/components/marketing/hero.tsx"]), "scoped");
    expect(plan.run).toEqual({ ...everything, typecheck_convex: false });
    expect(Object.keys(plan.skipped)).toEqual(["typecheck_convex"]);
  });
  it("runs everything for backend, mixed, critical and unknown pull requests", () => {
    for (const paths of [["convex/leads.ts"], ["src/x.tsx", "convex/leads.ts"], ["package.json"], ["mystery/file"]]) {
      expect(planFor(classify(paths), "scoped")).toEqual({ run: everything, skipped: {} });
    }
  });
  it("writes a summary that names the skips", () => {
    const classification = classify(["src/components/marketing/hero.tsx"]);
    const markdown = summaryMarkdown(classification, planFor(classification, "scoped"), "scoped");
    expect(markdown).toContain("Change scope: frontend");
    expect(markdown).toContain("typecheck_convex");
  });
});

describe("the Vercel build decision", () => {
  it("skips only documentation", () => {
    expect(needsBuild(classify(["docs/a.md", "README.md"])).build).toBe(false);
    expect(needsBuild(classify(["docs/a.md", "src/x.tsx"])).build).toBe(true);
    expect(needsBuild(classify(["convex/leads.ts"])).build).toBe(true);
    expect(needsBuild(classify(null)).build).toBe(true);
  });
});

// What the skips rely on. If one of these fails, a skip could hide a real failure: fix the rule, not the test.
const CODE_FILE = /\.(?:[cm]?[jt]sx?)$/;
function walk(dir, files = []) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "_generated" || name.startsWith(".")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, files);
    else if (CODE_FILE.test(name)) files.push(path);
  }
  return files;
}
const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

describe("what the skips rely on", () => {
  it("documentation that code reads is never docs", () => {
    // This rule's own tests name docs paths as examples; they read none of them.
    const own = new Set(["scripts/change-scope.test.mjs", "scripts/vercel-ignore-build.test.mjs"]);
    const readers = ["src", "convex", "scripts", "tests"].flatMap((dir) => walk(dir)).filter((file) => !own.has(file));
    const found = new Set();
    for (const file of readers) {
      const text = stripComments(readFileSync(file, "utf8"));
      if (!/readFileSync|readFile\(|createReadStream|readdirSync|import\.meta\.glob|\?raw/.test(text)) continue;
      // A path literal, or the fixed start of a template (`docs/operations/${name}` reads everything under it).
      for (const match of text.matchAll(/["'`]((?:\.\.?\/)*)((?:docs|tutorials)\/[^"'`$\s]*)(?:["'`]|\$\{)/g)) {
        // Only where something is read or looked up, not a path named in data or a message.
        const line = text.slice(text.lastIndexOf("\n", match.index) + 1, text.indexOf("\n", match.index));
        if (!/read|resolve|join|URL|exists|stat|glob|import/i.test(line)) continue;
        const resolved = (match[1] ? relative(process.cwd(), normalize(join(dirname(file), match[1], match[2]))) : match[2]).replace(/\/?$/, match[2].endsWith("/") ? "/" : "");
        found.add(resolved);
      }
    }
    for (const path of found) {
      // Writing generated docs (scripts that produce them) is fine; reading them is what matters, and anything
      // read must not be classified as docs.
      if (/^docs\/integrations\/jobber\/gallery/.test(path)) continue;
      expect(classifyPath(path.endsWith("/") ? `${path}any.md` : path).category, `${path} is read by code`).not.toBe("docs");
    }
    for (const path of DOCS_READ_BY_CODE.keys()) expect([...found].some((read) => read === path || (path.endsWith("/") && read.startsWith(path))), `${path} is listed but no longer read`).toBe(true);
  });

  it("the backend's compiled code imports nothing from the site, directly or indirectly", () => {
    // What `tsc -p convex` compiles (convex/tsconfig.json: everything but tests and _generated) and every file it
    // reaches through imports, transitively: none may be the site's, or a site-only change could break the backend's
    // type check. Convex's own tests may import site code (contract tests): the app's type check and the tests job
    // cover them, and both run for every site change.
    const resolve = (from, spec) => {
      const base = normalize(join(dirname(from), spec));
      for (const candidate of [base, ...[".ts", ".tsx", ".mts", ".js", ".mjs", ".json"].map((ext) => base + ext), ...["index.ts", "index.tsx", "index.js"].map((name) => join(base, name))]) {
        try {
          if (statSync(candidate).isFile()) return relative(process.cwd(), candidate);
        } catch {
          // not this one
        }
      }
      return relative(process.cwd(), base);
    };
    const seen = new Set();
    const queue = walk("convex").map((file) => relative(process.cwd(), file)).filter((file) => !/\.test\.ts$/.test(file));
    const reachedFromSite = [];
    while (queue.length) {
      const file = queue.pop();
      if (seen.has(file)) continue;
      seen.add(file);
      if (classifyPath(file).category === "frontend") reachedFromSite.push(file);
      if (!CODE_FILE.test(file)) continue;
      let text;
      try {
        text = stripComments(readFileSync(file, "utf8"));
      } catch {
        continue;
      }
      for (const match of text.matchAll(/(?:from|import\(|require\(|vi\.mock\()\s*["']([^"']+)["']/g)) {
        const spec = match[1];
        if (spec.startsWith("@/") || spec.startsWith("src/")) reachedFromSite.push(`${file} → ${spec}`);
        else if (spec.startsWith(".")) queue.push(resolve(file, spec));
      }
    }
    expect(reachedFromSite).toEqual([]);
    expect(seen.size).toBeGreaterThan(100);
  });
});
