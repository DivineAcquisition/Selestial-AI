import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

import selestial from "./tools/eslint/no-silent-failure.mjs";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // The access builders cast Convex's registration types. The reason is at the top of the file.
    files: ["convex/lib/builders.ts"],
    rules: { "@typescript-eslint/no-explicit-any": "off" },
  },
  {
    // A failed action says so (docs/reliability/04-errors.md).
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}"],
    plugins: { selestial },
    rules: { "selestial/no-silent-failure": "error" },
  },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", "convex/_generated/**", ".claude/**", "mobile/**"]),
]);

export default eslintConfig;
