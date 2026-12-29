/**
 * Starts the local sandbox: bundles the product's screens with Vite, starts the backend (./backend.sandbox.ts) and serves both
 * on this computer. Used by ./run.mjs, which checks it, and by a person through `npm run sandbox:agents`.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, request as forward } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const mocks = path.resolve(here, "../interaction/mocks");
const require = createRequire(path.join(root, "package.json"));

const TYPES = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg", ".woff2": "font/woff2" };

async function bundle(out) {
  const { build } = await import(require.resolve("vite"));
  const postcss = require("postcss");
  const tailwind = require("@tailwindcss/postcss");
  await build({
    root: here,
    logLevel: "warn",
    configFile: false,
    define: { "process.env.NODE_ENV": JSON.stringify("development"), "process.env": "{}" },
    resolve: {
      alias: [
        { find: /^@\//, replacement: `${path.join(root, "src")}/` },
        { find: /^convex\/react$/, replacement: path.join(here, "live-convex.tsx") },
        { find: /^next\/navigation$/, replacement: path.join(mocks, "next-navigation.ts") },
        { find: /^next\/link$/, replacement: path.join(mocks, "next-link.tsx") },
        { find: /^next\/image$/, replacement: path.join(mocks, "next-image.tsx") },
      ],
    },
    build: { outDir: out, emptyOutDir: false, minify: false, sourcemap: false, rollupOptions: { input: path.join(here, "entry.tsx"), output: { entryFileNames: "app.js", chunkFileNames: "[name]-[hash].js", format: "es" } } },
  });
  const css = path.join(root, "src/app/globals.css");
  writeFileSync(path.join(out, "app.css"), (await postcss([tailwind({ base: root })]).process(readFileSync(css, "utf8"), { from: css })).css);
}

/** The pages run on the scene's own clock, so "2 hours ago" reads as it does in the backend. */
const page = (now) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Agent collaboration sandbox</title>
<link rel="icon" href="data:,"><link rel="stylesheet" href="/app.css"><style>@font-face{font-family:Inter;src:url(/fonts/InterVariable.woff2) format("woff2");font-weight:100 900}:root{--font-sans:Inter}</style><script>
(() => { const Real = Date, offset = ${now} - Real.now();
  const Moved = class extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + offset); } static now() { return Real.now() + offset; } };
  window.Date = Moved; })();
</script></head>
<body class="min-h-screen bg-background font-sans text-foreground antialiased"><div data-app-text data-operator data-violet-glass class="min-h-screen"><div id="root"></div></div>
<script type="module" src="/app.js"></script></body></html>`;

/** @returns {Promise<{ base: string, post: (path: string, body?: object) => Promise<any>, stop: () => Promise<void> }>} */
export async function startSandbox({ port = 0, scene = "recurring", live = true, verbose = false } = {}) {
  const out = mkdtempSync(path.join(tmpdir(), "collab-sandbox-"));
  const backend = spawn(process.execPath, [path.join(root, "node_modules/vitest/vitest.mjs"), "run", "--config", path.join(here, "vitest.config.ts")], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  const ready = new Promise((resolve, reject) => {
    const read = (part) => {
      log += part;
      if (verbose) process.stdout.write(part);
      const found = /COLLAB_SANDBOX_READY (\d+)/.exec(log);
      if (found) resolve(Number(found[1]));
    };
    backend.stdout.on("data", (part) => read(String(part)));
    backend.stderr.on("data", (part) => read(String(part)));
    backend.on("exit", (code) => reject(new Error(`The sandbox's backend stopped (${code}).\n${log.slice(-4000)}`)));
  });
  // The page and its backend are made at the same time: neither needs the other.
  const [backendPort] = await Promise.all([ready, bundle(out)]);
  const call = (method, where, body) =>
    new Promise((resolve, reject) => {
      const sent = forward({ host: "127.0.0.1", port: backendPort, path: where, method }, (answer) => {
        let text = "";
        answer.on("data", (part) => (text += part));
        answer.on("end", () => resolve(text));
      });
      sent.on("error", reject);
      sent.end(body);
    });
  const post = async (where, body = {}) => {
    const answer = JSON.parse(await call("POST", where, JSON.stringify(body)));
    if (answer.error) throw new Error(`${where}: ${JSON.stringify(answer.error)}`);
    return answer;
  };
  const server = createServer((request, response) => {
    const name = new URL(request.url ?? "/", "http://x").pathname;
    if (name.startsWith("/__sandbox/")) {
      let text = "";
      request.on("data", (part) => (text += part));
      request.on("end", () =>
        call(request.method, name.slice("/__sandbox".length), text).then(
          (answer) => response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end(answer),
          () => response.writeHead(502).end(),
        ),
      );
      return;
    }
    const file = path.normalize(name.slice(1));
    const found = [path.join(out, file), path.join(root, "public", file), path.join(root, "src", file)].find((one) => path.extname(one) in TYPES && existsSync(one));
    if (found) return void response.writeHead(200, { "content-type": TYPES[path.extname(found)] ?? "application/octet-stream" }).end(readFileSync(found));
    // Every address inside the app is the same page, which draws the screen for it.
    if (name === "/" || name.startsWith("/app")) return void call("GET", "/version").then((answer) => response.writeHead(200, { "content-type": "text/html" }).end(page(JSON.parse(answer).now)));
    response.writeHead(404).end();
  });
  await post("/scene", { scene, live });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    post,
    stop: async () => {
      backend.removeAllListeners("exit");
      const ended = new Promise((resolve) => backend.once("exit", resolve));
      await call("GET", "/stop").catch(() => undefined);
      server.close();
      server.closeAllConnections?.();
      await Promise.race([ended, new Promise((resolve) => setTimeout(resolve, 5000))]);
      backend.kill();
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const sandbox = await startSandbox({ port: Number(process.env.PORT ?? 4310), scene: process.argv[2] ?? "recurring" });
  console.log(`\nAgent collaboration sandbox: ${sandbox.base}\nSynthetic companies, mocked model and delivery, no keys. Press Ctrl+C to stop.\n`);
  process.on("SIGINT", () => void sandbox.stop().then(() => process.exit(0)));
}
