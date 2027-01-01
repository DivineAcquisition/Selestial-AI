/**
 * Every button on every page, pressed once, as the Owner of a company with real work in it (Juniper, ./everything.ts).
 *
 * Each press starts from the page as it opens. What is looked for: the page is still there, nothing failed with a fault
 * instead of words, something happened, and what opened is as sound as the page was. A form that opens is then sent as it
 * is, empty: it has to say what is missing. Everything happens on this machine, so nothing needs to be held back.
 *
 * Of controls that look alike in one list, two are pressed. EVERY_BUTTON_OUT, EVERY_PAGE_ONLY as in every-page.
 */
import { writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import type { Page } from "playwright";

import { begin } from "./journey";
import { addressesFor, juniper, lived, look, still, waiting } from "./everything";

type Control = { at: number; name: string; aria: string | null };
/** Runs in the page. The controls a person can press in the page itself (its frame is pressed once, on Home), marked so they can be found again. */
function controls(frame: boolean): Control[] {
  const root = frame ? document.body : (document.querySelector("main#content") ?? document.body);
  const alike = new Map<string, number>();
  const out: Control[] = [];
  [...root.querySelectorAll<HTMLElement>("button,[role=button],[role=tab],[role=switch],[role=checkbox],[role=radio],[role=combobox],summary")].forEach((item, at) => {
    const box = item.getBoundingClientRect();
    if (box.width < 4 || box.height < 4 || (item as HTMLButtonElement).disabled || item.getAttribute("aria-disabled") === "true" || item.closest("[inert],[aria-hidden=true]")) return;
    const row = item.closest("li,tr,article,[role=row],[role=listitem]");
    const shape = `${item.tagName}|${item.className}|${row ? row.parentElement?.className : item.textContent?.trim()}|${item.getAttribute("role")}|${row ? "" : item.getAttribute("aria-label")}`;
    const n = (alike.get(shape) ?? 0) + 1;
    alike.set(shape, n);
    if (n <= 2) out.push({ at, aria: item.getAttribute("aria-label"), name: (item.getAttribute("aria-label") ?? item.innerText ?? "").trim().replace(/\s+/g, " ").slice(0, 70) || item.outerHTML.slice(0, 90) });
  });
  return out;
}
const SELECTOR = "button,[role=button],[role=tab],[role=switch],[role=checkbox],[role=radio],[role=combobox],summary";
/** Runs in the page: starts counting what changes. */
function count() {
  const w = window as unknown as { __changed: number; __opened: string[] };
  w.__changed = 0;
  w.__opened = [];
  window.open = ((url: string) => (w.__opened.push(String(url)), null)) as never;
  new MutationObserver((list) => (w.__changed += list.filter((row) => row.type !== "attributes" || /^(aria-|data-(state|open|checked|selected|panel)|open|value|hidden)/.test(row.attributeName ?? "")).length)).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
}

it("every button does something, and nothing breaks", async () => {
  const j = await begin();
  const report: { pattern: string; button: string; found: string[] }[] = [];
  const pressed: Record<string, number> = {};
  const keep = () => process.env.EVERY_BUTTON_OUT && writeFileSync(process.env.EVERY_BUTTON_OUT, JSON.stringify({ report, pressed }, null, 1));
  try {
    const companyId = await juniper(j);
    await lived(j, companyId);
    const only = process.env.EVERY_PAGE_ONLY ? new RegExp(process.env.EVERY_PAGE_ONLY) : null;
    const phone = process.env.EVERY_BUTTON_ON === "phone";
    const { page, context } = await j.open("presenter", { viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 900 } });
    context.setDefaultTimeout(4_000);
    // What one press left behind in the browser (a panel put away, a view chosen) is not there for the next.
    const open = async (at: string, page: Page) => {
      await page.evaluate(() => (localStorage.clear(), sessionStorage.clear())).catch(() => undefined);
      await page.goto(at);
      await still(page);
    };
    for (const { pattern, at } of (await addressesFor(j, companyId)).filter((row) => row.at && (!only || only.test(row.pattern)))) {
      // A page that doesn't settle is a finding, and the pages after it are still pressed.
      const opened = await open(at!, page).then(() => null, (error: Error) => error.message.split("\n")[0]);
      if (opened) {
        report.push({ pattern, button: "(the page itself)", found: [`didn't settle: ${opened.slice(0, 200)}`] });
        continue;
      }
      const base = new Set((await page.evaluate(look)).found);
      const list = await page.evaluate(controls, pattern === "/app");
      pressed[pattern] = 0;
      for (const control of list) {
        const found: string[] = [];
        const [problems, refusals] = [j.problems.length, j.bridge.refusals.length];
        const calls = j.bridge.calls.length;
        const check = async (when: string) => {
          await page.waitForTimeout(100);
          await still(page, 2_500);
          const seen = await page.evaluate(look);
          for (const row of seen.found) if (!base.has(row) && !/main headings$/.test(row)) found.push(`${when}: ${row}`);
          for (const row of await waiting(page)) found.push(`${when}, never answered: ${row.slice(0, 160)}`);
        };
        try {
          await open(at!, page);
          await page.evaluate(count);
          // The setup screens stand alone, without the app's frame: as `controls` counted them.
          const inside = page.locator(pattern !== "/app" && (await page.locator("main#content").count()) ? "main#content" : "body").first();
          const named = control.aria ? inside.locator(SELECTOR).and(page.getByLabel(control.aria, { exact: true })) : null;
          const item = named && (await named.count()) === 1 ? named : inside.locator(SELECTOR).nth(control.at);
          const before = page.url();
          await item.click({ timeout: 2_500 });
          await check("after pressing");
          const state = await page.evaluate(() => ({ changed: (window as unknown as { __changed?: number }).__changed ?? 1, opened: (window as unknown as { __opened?: string[] }).__opened ?? [], focus: document.activeElement?.matches("input,textarea,select") ?? false }));
          if (!state.changed && !state.opened.length && !state.focus && page.url() === before && j.bridge.calls.length === calls) found.push("nothing happened");
          // A form that opened, sent as it is.
          const dialog = page.getByRole("dialog").last();
          if (await dialog.count()) {
            const send = dialog.locator("button[type=submit]:not([disabled])").last();
            if (await send.count()) {
              await send.click();
              await check(`after sending "${(await dialog.count()) ? ((await send.textContent({ timeout: 500 }).catch(() => "")) ?? "").trim() : ""}" empty`);
            }
          }
        } catch (error) {
          // Playwright's own account of why: covered by something, moving, or gone.
          const why = (error as Error).message.split("\n").find((line) => /intercepts|not visible|not stable|not enabled|detached|outside of the viewport/.test(line)) ?? (error as Error).message.split("\n")[0];
          found.push(`could not be pressed: ${why.trim().slice(0, 260)}`);
        }
        // Words meant for a person are an answer. A fault is not.
        for (const row of j.bridge.refusals.slice(refusals)) if (!row.asked) found.push(`fault in ${row.name}: ${row.message.slice(0, 260)}`);
        for (const row of j.problems.slice(problems)) found.push(row.slice(0, 260));
        pressed[pattern] = (pressed[pattern] ?? 0) + 1;
        if (found.length) report.push({ pattern, button: control.name, found: [...new Set(found)] });
      }
      keep();
    }
  } finally {
    keep();
    await j.close();
  }
  expect(report.map((row) => `${row.pattern} › ${row.button}: ${row.found.join("; ")}`)).toEqual([]);
}, 7_200_000);
