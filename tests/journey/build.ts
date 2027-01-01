/** Bundles the product's own screens for the journey once, before any test (./entry.tsx). Nothing here is deployed. */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const mocks = path.join(root, "tests/interaction/mocks");
const visual = path.join(root, "tests/visual/mocks");

export default async function setup() {
  // Each run has its own: two at once in one folder emptied it under each other, and a page's code went missing mid-run.
  const shared = process.env.JOURNEY_BUNDLE ?? (process.env.JOURNEY_KEEP_BUNDLE ? path.join(root, "node_modules/.cache/selestial-journey/kept") : null);
  const out = shared ?? path.join(root, `node_modules/.cache/selestial-journey/run-${process.pid}`);
  process.env.JOURNEY_BUNDLE = out;
  // Kept from one run to the next, for someone changing only a journey.
  if (process.env.JOURNEY_KEEP_BUNDLE && existsSync(path.join(out, "app.css"))) return;
  mkdirSync(out, { recursive: true });
  const require = createRequire(path.join(root, "package.json"));
  const { build } = await import(require.resolve("vite"));
  const env = { NODE_ENV: "development", NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_test_journey", NEXT_PUBLIC_CONVEX_URL: "http://127.0.0.1:3210" };
  await build({
    root: here,
    logLevel: "error",
    configFile: false,
    define: { "process.env.NODE_ENV": JSON.stringify("development"), "process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY": JSON.stringify(env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY), "process.env.NEXT_PUBLIC_CONVEX_URL": JSON.stringify(env.NEXT_PUBLIC_CONVEX_URL), "process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY": "window.__mapsKey", "process.env.NEXT_PUBLIC_SENTRY_DSN": "window.__sentryDsn", "process.env.NEXT_PUBLIC_RELEASE": "window.__release", "process.env": JSON.stringify(env) },
    resolve: {
      alias: [
        { find: /^(\.\.\/)+app\/(b|apply)\/actions$/, replacement: path.join(here, "mocks/public-actions.ts") },
        { find: /^@\//, replacement: `${path.join(root, "src")}/` },
        { find: /^convex\/react$/, replacement: path.join(here, "mocks/convex-react.tsx") },
        { find: /^next\/navigation$/, replacement: path.join(here, "mocks/next-navigation.ts") },
        { find: /^next\/link$/, replacement: path.join(here, "mocks/next-link.tsx") },
        { find: /^next\/image$/, replacement: path.join(mocks, "next-image.tsx") },
        { find: /^next\/dynamic$/, replacement: path.join(here, "mocks/next-dynamic.tsx") },
        { find: /^(next\/(headers|server)|@clerk\/nextjs\/server|server-only)$/, replacement: path.join(here, "mocks/empty.ts") },
        { find: /^@clerk\/nextjs$/, replacement: path.join(visual, "clerk.tsx") },
        { find: /^@stripe\/react-stripe-js\/checkout$/, replacement: path.join(visual, "stripe-checkout.tsx") },
        { find: /^@stripe\/react-stripe-js$/, replacement: path.join(visual, "react-stripe-js.tsx") },
        { find: /^@stripe\/stripe-js\/pure$/, replacement: path.join(visual, "stripe-pure.ts") },
        { find: /^@stripe\/stripe-js$/, replacement: path.join(visual, "stripe-js.ts") },
      ],
    },
    build: { outDir: out, emptyOutDir: true, minify: false, sourcemap: false, cssCodeSplit: false, rollupOptions: { input: path.join(here, "entry.tsx"), output: { entryFileNames: "app.js", chunkFileNames: "c/[name]-[hash].js", assetFileNames: "a/[name]-[hash][extname]", format: "es" }, onwarn: () => undefined } },
  });
  const postcss = require("postcss");
  const tailwind = require("@tailwindcss/postcss");
  const css = path.join(root, "src/app/globals.css");
  // What a screen brings with it: the workflow canvas has its own stylesheet, and without it the steps aren't joined.
  const assets = path.join(out, "a");
  const brought = existsSync(assets) ? readdirSync(assets).filter((file) => file.endsWith(".css")).map((file) => readFileSync(path.join(assets, file), "utf8")) : [];
  writeFileSync(path.join(out, "app.css"), brought.join("\n") + (await postcss([tailwind({ base: root })]).process(readFileSync(css, "utf8"), { from: css })).css + readFileSync(path.join(root, "src/components/motion/preferences.css"), "utf8"));
  return () => {
    if (!shared) rmSync(out, { recursive: true, force: true });
  };
}
