/**
 * The cookie notice on the built site, on a phone and a desktop: it lies over the bottom of the screen, nothing on the
 * page moves when it appears, the first button stays clear of it, and a phone's open menu covers it. In the page's flow
 * it pushed the home page down 393px on a phone, a second after it opened, and taps on "Start free trial" missed. The website's chat bubble, which
 * sits over the same corner, waits until the notice is answered: a stand-in takes its place here, so the result doesn't
 * hang on whether the real one loads in time.
 *
 *   NEXT_PUBLIC_VERCEL_ANALYTICS=1 npm run build && npx next start -p 3210 &      (with it, the notice asks, as live)
 *   SMOKE_BASE=http://localhost:3210 node tests/e2e/cookie-notice.mjs [screenshot-directory]
 *
 * PW_CHROMIUM points at a Chromium binary when the installed Playwright has none of its own.
 */
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)("playwright");
const BASE = (process.env.SMOKE_BASE ?? "http://localhost:3210").replace(/\/+$/, "");
const shots = process.argv[2] ?? null;
if (shots) mkdirSync(shots, { recursive: true });

let failed = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || !detail ? "" : `: ${detail}`}`);
};

const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined });
for (const [size, viewport] of [["phone", { width: 390, height: 844 }], ["desktop", { width: 1280, height: 800 }]]) {
  for (const path of ["/", "/pricing", "/recruiter", "/founding", "/ai-team"]) {
    const where = `${path} on a ${size}`;
    const page = await browser.newPage({ viewport, reducedMotion: "reduce" });
    // Where the page's first heading was before the notice came, taken as soon as there is one.
    await page.addInitScript(() => {
      const look = () => {
        const heading = document.querySelector("main h1");
        if (!heading || document.querySelector('[aria-label="Cookie choices"]')) return requestAnimationFrame(look);
        window.headingBefore = heading.getBoundingClientRect().top + window.scrollY;
      };
      look();
    });
    await page.route("https://widgets.leadconnectorhq.com/**", (route) => route.abort());
    await page.addInitScript(() =>
      document.addEventListener("DOMContentLoaded", () => {
        const bubble = document.createElement("chat-widget");
        bubble.style.cssText = "position:fixed;right:0;bottom:0;width:240px;height:120px;z-index:2147483647;display:block;background:#188bf6";
        document.documentElement.append(bubble);
      }),
    );
    await page.goto(`${BASE}${path}`);
    const notice = page.getByRole("region", { name: "Cookie choices" });
    await notice.waitFor({ timeout: 15_000 });
    const found = await page.evaluate(() => {
      const box = document.querySelector('[aria-label="Cookie choices"]').getBoundingClientRect();
      const top = document.querySelector("main h1").getBoundingClientRect().top + window.scrollY;
      const buttons = [...document.querySelectorAll("main a, main button")].map((el) => el.getBoundingClientRect()).filter((at) => at.height >= 40 && at.width > 0);
      return { before: window.headingBefore, top, gap: Math.round(innerHeight - box.bottom), height: Math.round(box.height), noticeTop: Math.round(box.top), button: Math.round(Math.min(...buttons.map((at) => at.bottom))) };
    });
    if (shots) await page.screenshot({ path: `${shots}/${size}${path.replace(/\W/g, "-")}.png` });
    check(`${where}: the page stays where it was when the notice appears`, Math.abs(found.top - found.before) <= 2, JSON.stringify(found));
    const covered = await notice.getByRole("button").evaluateAll((all) =>
      all.filter((el) => el.getClientRects().length > 0).filter((el) => {
        const at = el.getBoundingClientRect();
        return !el.contains(document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2));
      }).map((el) => el.textContent),
    );
    check(`${where}: nothing covers the notice's buttons`, covered.length === 0, covered.join(", "));
    check(`${where}: the notice is at the bottom of the screen`, found.gap === 12, JSON.stringify(found));
    if (path === "/") check(`${where}: the first button is clear of the notice`, found.button <= found.noticeTop, JSON.stringify(found));
    if (path === "/" && size === "phone") {
      await page.getByRole("button", { name: "Open menu" }).click();
      const under = await notice.evaluate((el) => {
        const at = el.getBoundingClientRect();
        return !el.contains(document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2));
      });
      if (shots) await page.screenshot({ path: `${shots}/${size}-menu.png` });
      check("the open menu on a phone covers the notice", under);
      await page.keyboard.press("Escape");
    }
    if (path === "/") {
      await notice.getByRole("button", { name: "Manage preferences" }).click();
      check(`${where}: "Manage preferences" opens the choices`, await page.getByRole("dialog", { name: "Cookie preferences" }).isVisible());
      await page.getByRole("button", { name: "Close without saving" }).click();
      await notice.getByRole("button", { name: "Reject optional" }).click();
      check(`${where}: a choice closes the notice`, (await notice.count()) === 0);
      check(`${where}: the chat bubble comes back once it's answered`, await page.locator("chat-widget").first().isVisible());
    }
    await page.close();
  }
}
await browser.close();
console.log(failed ? `\n${failed} check(s) failed.` : "\nThe cookie notice is where it should be.");
process.exit(failed ? 1 : 0);
