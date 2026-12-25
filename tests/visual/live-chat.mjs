/**
 * Live chat in a real browser (docs/support/01-live-chat.md): the workspace's panel and button around the real
 * /chat-frame page, with a stand-in for Crisp's script (Crisp itself is never contacted).
 *
 *   node tests/visual/live-chat.mjs <screenshot-directory>
 *
 * It fails unless: Crisp is told who the Owner is and nothing about the workspace's page; opening, closing and new
 * messages work; another person's leftovers are cleared; a Manager gets no chat; a blocked script says so.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const mocks = path.join(root, "tests/interaction/mocks");
const require = createRequire(path.join(root, "package.json"));
const { chromium } = require("playwright");
const { build } = await import(require.resolve("vite"));
const postcss = require("postcss");
const tailwind = require("@tailwindcss/postcss");

const shots = process.argv[2];
if (!shots) throw new Error("Usage: node tests/visual/live-chat.mjs <screenshot-directory>");
mkdirSync(shots, { recursive: true });
const out = mkdtempSync(path.join(tmpdir(), "live-chat-"));
const WEBSITE_ID = "00000000-0000-4000-8000-000000000000";
const alias = [
  { find: /^@\//, replacement: `${path.join(root, "src")}/` },
  { find: /^convex\/react$/, replacement: path.join(here, "mocks/convex-live-chat.tsx") },
  { find: /^next\/navigation$/, replacement: path.join(mocks, "next-navigation.ts") },
  { find: /^next\/link$/, replacement: path.join(mocks, "next-link.tsx") },
  { find: /^next\/image$/, replacement: path.join(mocks, "next-image.tsx") },
  { find: /^@clerk\/nextjs$/, replacement: path.join(here, "mocks/clerk.tsx") },
];
const define = { "process.env.NODE_ENV": JSON.stringify("development"), "process.env.NEXT_PUBLIC_CRISP_WEBSITE_ID": JSON.stringify(WEBSITE_ID), "process.env": "{}" };
const shared = { root: here, logLevel: "error", configFile: false, define, resolve: { alias } };
const css = path.join(root, "src/app/globals.css");
await Promise.all([
  build({ ...shared, build: { outDir: out, emptyOutDir: false, minify: false, rollupOptions: { input: path.join(here, "live-chat-entry.tsx"), output: { entryFileNames: "app.js", format: "es" } } } }),
  build({ ...shared, build: { outDir: out, emptyOutDir: false, minify: false, lib: { entry: path.join(root, "src/lib/live-chat/frame.ts"), formats: ["es"], fileName: () => "frame.mjs" } } }),
  postcss([tailwind({ base: root })]).process(readFileSync(css, "utf8"), { from: css }).then((done) => writeFileSync(path.join(out, "app.css"), done.css)),
]);
const { FRAME_HTML } = await import(path.join(out, "frame.mjs"));
// The workspace's own title holds a client's name, as some of its pages do.
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Maria Gonzalez · Booking</title><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,"><link rel="stylesheet" href="/app.css"></head><body class="min-h-screen bg-background font-sans text-foreground antialiased"><div id="root"></div><script type="module" src="/app.js"></script></body></html>`;
const server = createServer((request, response) => {
  const name = new URL(request.url ?? "/", "http://x").pathname;
  const file = path.join(out, path.normalize(name));
  if (name === "/chat-frame") response.writeHead(200, { "content-type": "text/html" }).end(FRAME_HTML);
  else if (path.extname(name) && existsSync(file)) response.writeHead(200, { "content-type": name.endsWith(".css") ? "text/css" : "text/javascript" }).end(readFileSync(file));
  else response.writeHead(200, { "content-type": "text/html" }).end(html);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;

/** Crisp, as far as this page uses it: the queue, the open state, events and the unread count. */
const CRISP = `(() => {
  const queued = window.$crisp, on = {}, seen = window.__seen = { title: document.title, url: location.href, referrer: document.referrer, token: window.CRISP_TOKEN_ID, site: window.CRISP_WEBSITE_ID, kept: Object.keys(localStorage).filter((k) => k.startsWith("crisp-client")), set: {} };
  let open = false, count = 0;
  const box = document.createElement("div");
  box.style.cssText = "display:none;position:fixed;inset:0;padding:16px;font:14px sans-serif;background:#f5f2ff";
  box.innerHTML = "<p>Stand-in for Crisp</p><button id=x>Close from Crisp</button>";
  document.body.appendChild(box);
  const act = (what) => {
    if (what === "chat:open") { open = true; count = 0; box.style.display = "block"; on["chat:opened"]?.(); }
    if (what === "chat:close" && open) { open = false; box.style.display = "none"; on["chat:closed"]?.(); }
  };
  box.querySelector("#x").onclick = () => act("chat:close");
  const push = ([kind, name, value]) => { if (kind === "set") seen.set[name] = value; if (kind === "on") on[name] = value; if (kind === "do") act(name); };
  window.$crisp = { push, get: () => count };
  window.__message = () => { if (!open) count += 1; on["message:received"]?.(); };
  localStorage.setItem("crisp-client/session", "mine");
  queued.forEach(push);
  on["session:loaded"]?.("s");
})();`;

const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const errors = [];
async function visit({ query = "", width = 1280, height = 800, blocked = false, before } = {}) {
  const context = await browser.newContext({ viewport: { width, height } });
  await context.route("https://client.crisp.chat/**", (route) => (blocked ? route.abort() : route.fulfill({ contentType: "text/javascript", body: CRISP })));
  if (before) await context.addInitScript(before);
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${base}/app${query}`);
  return page;
}
const frameOf = async (page) => {
  await page.waitForFunction(() => document.querySelector("iframe")?.contentWindow?.__seen);
  return page.frames().find((frame) => frame.url().endsWith("/chat-frame"));
};
const button = (page) => page.locator("button[title^='Chat with Selestial']");

try {
  await Promise.all([
    (async () => {
      const page = await visit();
      await page.screenshot({ path: path.join(shots, "closed.png") });
      const boxes = await page.locator(".z-floating button").evaluateAll((all) => all.map((one) => one.getBoundingClientRect().toJSON()));
      assert.equal(boxes.length, 2, "both corner buttons show");
      assert.ok(boxes[0].right <= boxes[1].left, "and don't overlap");
      await button(page).click();
      const frame = await frameOf(page);
      await page.waitForFunction(() => !document.querySelector("[role=status]"));
      const seen = await frame.evaluate(() => window.__seen);
      assert.equal(seen.token, "k".repeat(64));
      assert.equal(seen.site, WEBSITE_ID);
      assert.deepEqual(seen.set["user:email"], ["dana@harborclean.test"]);
      assert.deepEqual(seen.set["user:company"], ["Harbor Clean Co."]);
      assert.equal(seen.title, "Chat with Selestial");
      assert.equal(seen.url, `${base}/chat-frame`);
      assert.equal(seen.referrer, "", "the workspace page's address isn't passed on");
      assert.ok(!JSON.stringify(seen).includes("Maria"), "nor is a client's name");
      await frame.locator("text=Stand-in for Crisp").waitFor({ timeout: 5000 });
      assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Chat with Selestial");
      await page.screenshot({ path: path.join(shots, "open.png") });

      await frame.click("#x");
      await button(page).waitFor();
      assert.equal(await page.locator("section[aria-label='Chat with Selestial']").evaluate((one) => one.inert), true, "Crisp's own close closes the panel");
      await frame.evaluate(() => window.__message());
      await page.locator("button[aria-label='Chat with Selestial’s team, 1 new message']").waitFor();
      await page.screenshot({ path: path.join(shots, "unread.png") });
      await page.getByRole("button", { name: /Chat with our team/ }).click();
      await frame.locator("text=Stand-in for Crisp").waitFor({ timeout: 5000 }); // Help & Support opens it too
      await page.keyboard.press("Escape");
      await button(page).waitFor();
      assert.equal(await button(page).getAttribute("aria-label"), "Chat with Selestial’s team", "opening it read the message");

      await page.getByRole("button", { name: "Forget" }).click();
      assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter((k) => /crisp-client|live-chat/.test(k))), [], "sign-out leaves nothing behind");
    })(),
    (async () => {
      const page = await visit({ before: () => { if (!localStorage.getItem("selestial.live-chat.person")) { localStorage.setItem("selestial.live-chat.person", "someone:else"); localStorage.setItem("crisp-client/session", "theirs"); } } });
      const frame = await frameOf(page);
      assert.deepEqual(await frame.evaluate(() => window.__seen.kept), [], "someone else's conversation is cleared first");
    })(),
    (async () => {
      const page = await visit({ query: "?role=manager" });
      await page.waitForTimeout(5000);
      assert.equal(await page.locator("iframe").count(), 0, "a Manager has no chat");
      assert.equal(await button(page).count(), 0);
    })(),
    (async () => {
      const page = await visit({ width: 390, height: 844, blocked: true });
      await button(page).click();
      await page.getByRole("alert").waitFor();
      await page.screenshot({ path: path.join(shots, "blocked-phone.png") });
    })(),
    (async () => {
      const page = await visit({ width: 390, height: 844 });
      await page.screenshot({ path: path.join(shots, "closed-phone.png") });
      await button(page).click();
      await frameOf(page);
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(shots, "open-phone.png") });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "nothing scrolls sideways");
    })(),
  ]);
  assert.deepEqual(errors, []);
  console.log("Live chat: every check passed.");
} finally {
  await browser.close();
  server.close();
}
