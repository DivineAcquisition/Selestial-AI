/**
 * A server component may render a client component, never call one of its functions. Next replaces every export of
 * a "use client" module with a reference on the server, so a call like `asTab(...)` from a server page compiles,
 * passes the type check and the build, then throws on the first request ("Attempted to call asTab() from the server
 * but asTab is on the client"). That reached production once on /app/help.
 *
 * This walks the server side of the import graph from every page, layout and route under src/app, stopping at each
 * "use client" module, and fails on any call of a function imported across that line.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "../../..");
const src = path.join(root, "src");
const ENTRY = /^(page|layout|template|not-found|default|loading|opengraph-image|twitter-image|icon|apple-icon|sitemap|robots|route)\.tsx?$/;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (ENTRY.test(name)) out.push(full);
  }
  return out;
}

function resolve(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? path.join(src, spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(from), spec) : null;
  if (!base) return null;
  for (const candidate of [`${base}.tsx`, `${base}.ts`, path.join(base, "index.tsx"), path.join(base, "index.ts"), base]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

const sourceOf = new Map<string, string>();
const read = (file: string) => sourceOf.get(file) ?? (sourceOf.set(file, readFileSync(file, "utf8")), sourceOf.get(file)!);
const isClient = (file: string) => /^\s*(?:(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)\s*)*["']use client["']/.test(read(file));

/** `import { a, b as c } from "…"` and `import d from "…"`, value imports only. */
function importsOf(source: string) {
  const out: { names: string[]; spec: string }[] = [];
  for (const match of source.matchAll(/import\s+(?!type\b)([^;]*?)\s+from\s+["']([^"']+)["']/g)) {
    const clause = match[1];
    const names: string[] = [];
    const braces = /\{([^}]*)\}/.exec(clause);
    if (braces) {
      for (const part of braces[1].split(",")) {
        const item = part.trim();
        if (!item || item.startsWith("type ")) continue;
        names.push(item.split(/\s+as\s+/).pop()!.trim());
      }
    }
    const fallback = clause.replace(/\{[^}]*\}/, "").replace(/,/g, " ").trim();
    if (/^[A-Za-z_$][\w$]*$/.test(fallback)) names.push(fallback);
    out.push({ names, spec: match[2] });
  }
  return out;
}

function serverCallsIntoClient(entries: string[]): string[] {
  const seen = new Set<string>();
  const stack = entries.filter((file) => !isClient(file));
  const problems: string[] = [];
  while (stack.length) {
    const file = stack.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const source = read(file);
    for (const { names, spec } of importsOf(source)) {
      const target = resolve(file, spec);
      if (!target) continue;
      if (!isClient(target)) {
        stack.push(target);
        continue;
      }
      for (const name of names) {
        // A call, not a JSX tag (<Name) or a property (x.name(...)).
        for (const call of source.matchAll(new RegExp(`(?<![<\\w.$])${name.replace(/\$/g, "\\$")}\\s*\\(`, "g"))) {
          problems.push(`${path.relative(root, file)}:${source.slice(0, call.index).split("\n").length} calls ${name}() from ${path.relative(root, target)}`);
        }
      }
    }
  }
  return problems;
}

describe("server components never call client functions", () => {
  it("finds no call across the boundary", () => {
    const problems = serverCallsIntoClient(walk(path.join(src, "app")));
    expect(problems, `Move these functions to a module without "use client", or call them inside a client component:\n${problems.join("\n")}`).toEqual([]);
  });
});
