/**
 * The product's real pages in a browser, over the real backend: the website as it is built and served, for customers and
 * cleaners (its own live connection included), and the office's screens as tests/journey bundles them, signed in as a person
 * of the run. Clerk's sign-in is the one thing stood in for. Every browser reads the backend's clock.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { request as ask } from "node:http";
import { createServer } from "node:https";
import { connect } from "node:net";
import { createRequire } from "node:module";
import path from "node:path";
import type { Browser, BrowserContextOptions, Page } from "playwright";

import { BACKEND_PORT, CERTS, SITE_PORT, siteEnv } from "../../booking/build";
import { serveBackend } from "../../booking/backend";
import { startBridge } from "../../journey/bridge";
import { ahead, PORT, root } from "./container";
import { hosted } from "./target";
import type { Live } from "./world";

const { chromium } = createRequire(path.join(process.cwd(), "package.json"))("playwright") as typeof import("playwright");
export const SITE = `http://127.0.0.1:${SITE_PORT}`;
export const DESK = { viewport: { width: 1440, height: 900 } };
export const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const SHOTS = process.env.NOTICE_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

/** The website's server calls a backend only over HTTPS, as in production: this gives the throwaway one a certificate. */
async function overTls() {
  const at = { host: "127.0.0.1", port: PORT };
  const server = createServer({ key: readFileSync(path.join(CERTS, "key.pem")), cert: readFileSync(path.join(CERTS, "cert.pem")) }, (request, response) => {
    const up = ask({ ...at, path: request.url, method: request.method, headers: request.headers }, (answer) => {
      response.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(response);
    });
    up.on("error", () => (response.headersSent ? response.destroy() : response.writeHead(502).end()));
    request.pipe(up);
  });
  server.on("upgrade", (request, socket, head) => {
    const up = connect(at.port, at.host, () => {
      up.write(`${request.method} ${request.url} HTTP/1.1\r\n${request.rawHeaders.reduce((all, part, i) => all + part + (i % 2 ? "\r\n" : ": "), "")}\r\n`);
      up.write(head);
      up.pipe(socket).pipe(up);
    });
    for (const one of [up, socket]) one.on("error", () => (up.destroy(), socket.destroy()));
  });
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(BACKEND_PORT, "127.0.0.1", resolve));
  return () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); });
}

export async function front(w: Live) {
  // This machine's way out carries no live connection, so against the sandbox the site's pages are answered by asking again.
  const closeTls = hosted ? await serveBackend(w.t, { key: readFileSync(path.join(CERTS, "key.pem"), "utf8"), cert: readFileSync(path.join(CERTS, "cert.pem"), "utf8") }, BACKEND_PORT).then((one) => () => one.close()) : await overTls();
  if (await fetch(SITE).then(() => true, () => false)) throw new Error(`Something is already serving ${SITE}. Stop it, then run this again.`);
  const site = spawn(process.execPath, [path.join(root, "node_modules/next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", String(SITE_PORT)], { cwd: root, env: siteEnv(), stdio: ["ignore", "pipe", "pipe"], detached: true });
  let log = "";
  for (const stream of [site.stdout, site.stderr]) stream.on("data", (part: Buffer) => (log += part.toString()));
  for (let i = 0; !(await fetch(`${SITE}/robots.txt`).then((answer) => answer.ok, () => false)); i += 1) {
    if (i > 200 || site.exitCode !== null) throw new Error(`The site didn't start:\n${log.slice(-2000)}`);
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  const bridge = await startBridge(w.t);
  const browser: Browser = await chromium.launch(existsSync(chromium.executablePath()) ? {} : { executablePath: "/opt/pw-browsers/chromium" });
  const problems: string[] = [];
  /** Pages stay open while the backend restarts under them: what the browser says about a dropped line then isn't a fault. */
  const LINE = /Failed to load resource|WebSocket|\[CONVEX|ERR_|<link rel=preload>|connection|Hydration/i;
  async function page(options: BrowserContextOptions & { who?: string } = {}): Promise<Page> {
    const { who, ...size } = options;
    const context = await browser.newContext({ baseURL: who ? bridge.url : SITE, ignoreHTTPSErrors: true, deviceScaleFactor: SHOTS ? 2 : 1, ...DESK, ...size });
    context.setDefaultTimeout(20_000);
    if (who) await context.addCookies([{ name: "journey", value: who, url: bridge.url }]);
    await context.addInitScript((shift) => {
      const Real = Date;
      const now = () => Real.now() + shift;
      window.Date = new Proxy(Real, { construct: (target, args) => (args.length ? new target(...(args as [])) : new target(now())), apply: () => new Real(now()).toString(), get: (target, key) => (key === "now" ? now : Reflect.get(target, key)) }) as DateConstructor;
      const read = Storage.prototype.getItem;
      Storage.prototype.getItem = function (key: string) {
        return key.startsWith("selestial:welcome-tutorial:") ? "1" : read.call(this, key);
      };
    }, hosted ? 0 : ahead());
    context.on("page", (one) => {
      const where = () => new URL(one.url()).pathname.replace(/[\w-]{20,}\.[\w-]+/, "…");
      one.on("pageerror", (error) => problems.push(`page error at ${where()}: ${error.message.slice(0, 300)}`));
      one.on("console", (message) => message.type() === "error" && !LINE.test(message.text()) && problems.push(`console at ${where()}: ${message.text().slice(0, 300)}`));
    });
    // Anywhere else is outside this machine: refused, and reported.
    await context.route((url) => !["127.0.0.1", "localhost"].includes(url.hostname) && !/^(data|blob|about):/.test(url.protocol), (route) => {
      // The booking page brings Stripe's card form along. Nobody pays here, and it isn't let out.
      if (new URL(route.request().url()).hostname !== "js.stripe.com") problems.push(`a page asked for ${new URL(route.request().url()).hostname}`);
      return route.abort();
    });
    return context.newPage();
  }
  const seen = new Set<string>();
  /** A picture, and that the page fits its width. */
  async function shot(one: Page, name: string) {
    const wide = await one.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (wide > 1) problems.push(`${name} scrolls sideways by ${wide}`);
    if (!SHOTS || seen.has(name)) return;
    seen.add(name);
    await one.waitForTimeout(250);
    await one.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  }
  /** What every open page says, for a check that failed. */
  async function said() {
    const out: string[] = [];
    for (const context of browser.contexts()) for (const one of context.pages()) out.push(`${one.url().slice(0, 90)}\n${(await one.locator("body").innerText({ timeout: 1000 }).catch(() => "?")).replace(/^([\s\S]{500})[\s\S]*([\s\S]{1300})$/, "$1\n…\n$2")}`);
    return out.join("\n----\n");
  }
  return {
    page, shot, said, problems, bridge, browser,
    /** A link as it was in the message, on this machine's copy of the site. */
    path: (words: string, kind: RegExp) => {
      const found = [...words.matchAll(/https?:\/\/[^\s"<>)]+/g)].map((match) => new URL(match[0].replace(/[.,]$/, ""))).find((url) => kind.test(url.pathname));
      if (!found) throw new Error(`No ${kind} link in: ${words.slice(0, 200)}`);
      return `${found.pathname}${found.search}`;
    },
    close: async () => {
      await browser.close();
      if (site.pid) process.kill(-site.pid, "SIGTERM");
      await bridge.close();
      await closeTls();
    },
  };
}
export type Front = Awaited<ReturnType<typeof front>>;
