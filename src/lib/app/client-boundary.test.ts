/**
 * A server component can render a client component, but it can't call a function from a "use client" module:
 * Next.js answers "Attempted to call X() from the server but X is on the client", and the page fails for everyone
 * (it happened to /app/help). Builds and unit tests don't catch it, so this reads every server file under src/app
 * and fails when it imports a lowercase name (a function or value, not a component) from a "use client" module.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "../../..");

function files(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...files(full));
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

const isClient = (source: string) => /^\s*(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*["']use client["']/.test(source);

function resolve(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? path.join(root, "src", spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(from), spec) : null;
  if (!base) return null;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

describe("server files never call functions from client modules", () => {
  it("imports only components (capitalised names) and types from \"use client\" modules", () => {
    const problems: string[] = [];
    for (const file of files(path.join(root, "src/app"))) {
      const source = readFileSync(file, "utf8");
      if (isClient(source)) continue;
      for (const match of source.matchAll(/import\s+(?!type\b)\{([^}]*)\}\s+from\s+["']([^"']+)["']/g)) {
        const target = resolve(file, match[2]);
        if (!target || !isClient(readFileSync(target, "utf8"))) continue;
        const names = match[1].split(",").map((part) => part.trim()).filter((part) => part && !part.startsWith("type "));
        for (const name of names) {
          const local = name.split(/\s+as\s+/).pop()!.trim();
          if (/^[a-z]/.test(local)) problems.push(`${path.relative(root, file)} imports ${local} from client module ${path.relative(root, target)}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });
});
