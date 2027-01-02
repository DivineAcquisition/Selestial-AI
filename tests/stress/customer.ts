/** A customer who can carry on from any screen of the booking page, and one who behaves badly first. */
import type { Page } from "playwright";

export type Person = { first: string; last: string; email: string; zip?: string; line1?: string; bedrooms?: string; /** Which open day and time to take, counted from the first. */ day?: number; slot?: number };
export type Screen = "confirmed" | "sent" | "zip" | "stopped" | "contact" | "size" | "service" | "details" | "card" | "square" | "checkout" | "loading" | "unknown";

/** What the customer is looking at, read from the page the way they would see it. */
export const screen = (page: Page): Promise<Screen> =>
  page.evaluate(() => {
    const shown = (el: Element | null) => Boolean(el && (el as HTMLElement).getClientRects().length);
    const text = document.body.innerText;
    const buttons = [...document.querySelectorAll("button")].filter(shown).map((b) => b.innerText.trim() || b.getAttribute("aria-label") || "");
    const has = (re: RegExp) => buttons.some((b) => re.test(b));
    if (/Booking confirmed/i.test(text)) return "confirmed";
    if (/Request received|Question sent/i.test(text)) return "sent";
    if (/Square checkout \(stand-in\)/i.test(text)) return "square";
    if (shown(document.querySelector("#bk-zip"))) return "zip";
    if (/We don't currently serve/.test(text)) return "stopped";
    if (shown(document.querySelector("#bk-first"))) return "contact";
    if (document.querySelector('[role="radiogroup"][aria-label="Bedrooms"]')) return "size";
    if (has(/^(Choose Standard clean|Selected)/) || document.querySelector('button[aria-label^="Choose Standard clean"]')) return "service";
    if (shown(document.querySelector("#bk-line1"))) return "details";
    if (shown(document.querySelector('[data-stand-in^="stripe"]'))) return "card";
    if (/Review and reserve|Price breakdown|Payment details/i.test(text)) return "checkout";
    if (/Loading|This is taking longer|didn't finish loading/.test(text) || text.trim().length < 5) return "loading";
    return "unknown";
  });

const DAY = /^(January|February|March|April|May|June|July|August|September|October|November|December) \d+$/;
const quick = { timeout: 4_000 };

/** One step forward, whatever is on screen. Says what it did; a press that didn't land is tried again next time round. */
export async function step(page: Page, who: Person): Promise<string> {
  const at = await screen(page).catch(() => "loading" as const);
  try {
    if (at === "zip") {
      await page.locator("#bk-zip").fill(who.zip ?? "02108", quick);
      await page.getByRole("button", { name: /^(Continue|Check|Get started|See)/ }).first().click(quick);
    } else if (at === "stopped") await page.getByRole("button", { name: "Change ZIP code" }).click(quick);
    else if (at === "contact") {
      await page.locator("#bk-first").fill(who.first, quick);
      await page.locator("#bk-last").fill(who.last, quick);
      await page.locator("#bk-email").fill(who.email, quick);
      await page.locator("#bk-phone").fill("6175550199", quick);
      await page.getByRole("button", { name: "See my price" }).click(quick);
    } else if (at === "size") {
      const range = page.getByRole("radiogroup", { name: "Property size" }).getByRole("radio");
      if ((await range.count()) && !(await page.locator('[role=radio][data-selected=true]').count())) await range.nth(2).click(quick);
      await page.getByRole("radiogroup", { name: "Bedrooms" }).getByRole("radio", { name: who.bedrooms ?? "2", exact: true }).click(quick);
      await page.getByRole("radiogroup", { name: "Bathrooms" }).getByRole("radio", { name: "1", exact: true }).click(quick);
      await page.getByRole("button", { name: /^(Continue|Next)/ }).first().click(quick);
    } else if (at === "service") {
      const choose = page.getByRole("button", { name: /^Choose Standard clean/ });
      if (await choose.count()) await choose.first().click(quick);
      await page.getByRole("button", { name: "Selected" }).waitFor(quick);
      if (!(await page.locator('button[aria-pressed="true"][aria-label^="Arrives"]').count())) {
        const day = page.getByRole("button", { name: DAY }).and(page.locator("button:enabled"));
        // The calendar opens on a month with a day to press.
        await day.first().waitFor(quick);
        await day.nth(Math.min(who.day ?? 0, (await day.count()) - 1)).click(quick);
        const slot = page.getByRole("button", { name: /^(Arrives|Starts)/ }).and(page.locator("button:enabled"));
        await slot.first().waitFor(quick);
        await slot.nth(Math.min(who.slot ?? 0, (await slot.count()) - 1)).click(quick);
        await page.locator('button[aria-pressed="true"][aria-label^="Arrives"]').waitFor(quick);
      }
      await page.getByRole("button", { name: /^(Continue|Continue with this price)$/ }).first().click(quick);
    } else if (at === "details") {
      await page.locator("#bk-line1").fill(who.line1 ?? "12 Beacon St", quick);
      await page.getByLabel("City").fill("Boston", quick);
      await page.getByLabel("State").fill("MA", quick);
      if (/choose/i.test(await page.locator("#bk-q-pets").innerText(quick))) {
        await page.locator("#bk-q-pets").click(quick);
        await page.getByRole("option", { name: "No pets" }).click(quick);
      }
      await page.getByRole("button", { name: /^(Continue|Save|Review|Finish)/ }).first().click(quick);
    } else if (at === "checkout") {
      const go = page.getByRole("button", { name: /^(Pay \$[\d,.]+ with Stripe|Continue to Square|Pay \$[\d,.]+ with Square|Try again|Check again|Choose a (new )?time|Accept|Review the new|Continue with|Choose another time|Pick a (new )?time)/ }).and(page.locator("button:enabled"));
      // Nothing to press while the provider's form is on its way: they wait, as a person would.
      if (await go.count()) await go.first().click(quick);
      else await page.waitForTimeout(600);
    } else if (at === "card") await page.getByRole("button", { name: /^(Pay \$|Check payment status)/ }).and(page.locator("button:enabled")).last().click(quick);
    else if (at === "square") await page.getByRole("button", { name: "Pay", exact: true }).click(quick);
    // The browser's own "no internet" page, after leaving for Square without a connection: they reload it.
    else if (at === "unknown" && page.url().startsWith("chrome-error:")) await page.reload({ timeout: 8_000 });
    else await page.waitForTimeout(400);
  } catch (error) {
    await page.waitForTimeout(150).catch(() => undefined);
    return `${at}: ${(error as Error).message.split("\n")[0]!.slice(0, 110)}`;
  }
  await page.waitForTimeout(120).catch(() => undefined);
  return at;
}

/** Carries on until the booking is confirmed or sent. Throws with the trail when it never gets there. */
export async function finish(page: Page, who: Person, steps = 45): Promise<{ how: Screen; trail: string[] }> {
  const trail: string[] = [];
  let waited = 0;
  for (let i = 0; i < steps; i += 1) {
    const at = await screen(page).catch(() => "loading" as const);
    if (at === "confirmed" || at === "sent") return { how: at, trail };
    // A connection that dropped while the page was loading leaves it waiting: like a person, it waits and presses Reload.
    if (at === "loading" && trail.slice(-3).every((was) => was === "loading") && trail.length > 2) {
      const again = page.getByRole("button", { name: "Reload the page" });
      if (await again.waitFor({ timeout: 500 }).then(() => true, () => false)) await again.click({ timeout: 2_000 }).catch(() => undefined);
      waited += 1;
      if (waited < 60) i -= 1;
    }
    trail.push(await step(page, who));
  }
  const words = await page.locator("body").innerText().catch(() => "?");
  throw new Error(`${who.email} never finished.\nTrail: ${trail.slice(-16).join(" > ")}\nOn screen, at ${page.url()}:\n${words.slice(0, 1400)}`);
}

/** The same walk every time for the same seed. */
export function random(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (n: number) => Math.floor(next() * n), pick: <T,>(from: readonly T[]) => from[Math.floor(next() * from.length)]! };
}
