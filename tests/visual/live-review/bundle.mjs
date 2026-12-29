/**
 * Builds the Live Jobs design review into one HTML file that opens offline (./README.md):
 *
 *   node tests/visual/live-review/bundle.mjs <file.html>
 *
 * The screens are the app's own, bundled with stand-ins for Convex, Next.js and Google Maps (./mocks). It is not part of
 * the app: nothing under src imports it, and `next build` never reads it.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const require = createRequire(path.join(root, "package.json"));

/** Parts these two files keep to themselves, made readable to ./app-parts.ts in this bundle only. */
const PARTS = { "dispatch/live-jobs.tsx": "DayPicker, FiltersBar, Summary, LayerControls, VisitCard, AddressAttention", "dispatch/live/drawer.tsx": "VisitTab, ProgressTab, QualityTab, ActivityTab" };

export async function bundle() {
  const { build } = await import(require.resolve("vite"));
  const postcss = require("postcss");
  const tailwind = require("@tailwindcss/postcss");
  const mock = (name) => path.join(here, "mocks", name);
  const css = path.join(root, "src/app/globals.css");
  const agents = path.join(root, "public/agents");
  const portraits = readdirSync(agents).filter((name) => name.endsWith(".webp"));
  const pictures = Object.fromEntries(portraits.map((name) => [`/agents/${name}`, `data:image/webp;base64,${readFileSync(path.join(agents, name)).toString("base64")}`]));
  const [built, sheet] = await Promise.all([
    build({
      root: here,
      logLevel: "error",
      configFile: false,
      oxc: { jsx: { runtime: "automatic", development: false } },
      define: { "process.env.NODE_ENV": JSON.stringify("production"), "process.env": "{}", __PICTURES__: JSON.stringify(pictures) },
      plugins: [
        {
          name: "app-parts",
          enforce: "pre",
          transform(code, id) {
            const found = Object.entries(PARTS).find(([file]) => id.endsWith(file));
            return found ? `${code}\nexport { ${found[1]} };\n` : null;
          },
        },
      ],
      resolve: {
        alias: [
          { find: /^@\/components\/app\/use-now$/, replacement: mock("use-now.ts") },
          { find: /^@\/components\/app\/detail-panel$/, replacement: mock("detail-panel.tsx") },
          { find: /^@\/lib\/app\/maps$/, replacement: mock("maps.ts") },
          { find: /^@\//, replacement: `${path.join(root, "src")}/` },
          { find: /^convex\/react$/, replacement: mock("convex-react.tsx") },
          { find: /^next\/(navigation|link)$/, replacement: mock("navigation.tsx") },
          { find: /^next\/image$/, replacement: mock("image.tsx") },
          { find: /^@clerk\/nextjs$/, replacement: path.join(root, "tests/visual/mocks/clerk.tsx") },
          { find: /^@stripe\/react-stripe-js\/checkout$/, replacement: path.join(root, "tests/visual/mocks/stripe-checkout.tsx") },
          { find: /^@stripe\/stripe-js(\/pure)?$/, replacement: path.join(root, "tests/visual/mocks/stripe-js.ts") },
        ],
      },
      build: { write: false, minify: true, sourcemap: false, cssCodeSplit: false, rollupOptions: { input: path.join(here, "entry.tsx"), output: { format: "iife", codeSplitting: false } } },
    }),
    postcss([tailwind({ base: root, optimize: { minify: true } })]).process(readFileSync(css, "utf8"), { from: css }),
  ]);
  const output = (Array.isArray(built) ? built[0] : built).output;
  const code = output.find((file) => file.type === "chunk").code;
  const font = readFileSync(path.join(root, "src/fonts/InterVariable.woff2")).toString("base64");
  // Browser storage and the address can be refused inside a sandboxed frame; the app's own code expects to have them.
  const guard = `(()=>{for(const k of["localStorage","sessionStorage"]){try{window[k].length}catch{const m=new Map;Object.defineProperty(window,k,{value:{getItem:n=>m.get(n)??null,setItem:(n,v)=>void m.set(n,String(v)),removeItem:n=>void m.delete(n),clear:()=>m.clear(),key:()=>null,length:0}})}}})()`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Live Jobs detail: A, B or C</title><link rel="icon" href="data:,">
<style>@font-face{font-family:"Inter Variable";src:url(data:font/woff2;base64,${font}) format("woff2");font-weight:100 900;font-display:block}</style>
<style>${sheet.css.replace(/<\/style/gi, "<\\/style")}</style><style>:root{--font-sans:"Inter Variable";--font-mono:ui-monospace,monospace}</style></head>
<body class="min-h-screen bg-background font-sans text-foreground antialiased"><div id="root"></div><script>${guard}</script><script>${code.replace(/<\/script/gi, "<\\/script")}</script></body></html>`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  if (!file) throw new Error("Usage: node tests/visual/live-review/bundle.mjs <file.html>");
  mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const html = await bundle();
  writeFileSync(file, html);
  console.log(`${file}: ${(html.length / 1e6).toFixed(1)} MB`);
}
