import assert from "node:assert/strict";
import path from "node:path";

/** The sidebar (./sidebar.tsx): collapsing it to icons, reaching everything from there, and the phone's drawer. */
export async function checkSidebar({ check, base, shots }) {
  const start = `${base}?screen=sidebar`;
  const wide = { viewport: { width: 1440, height: 900 } };
  const phone = { viewport: { width: 390, height: 844 } };
  const shot = async (page, name) => {
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(350);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `${name} scrolls sideways`);
    if (shots) await page.screenshot({ path: path.join(shots, `sidebar-${name}.png`) });
  };
  const side = (page) => page.getByRole("complementary", { name: "Navigation" });
  const rail = (page) => page.getByTestId("sidebar-rail");
  const at = (page) => page.getByTestId("path").innerText();
  const width = async (page, expected) => {
    await page.waitForFunction((want) => Math.round(document.querySelector('[aria-label="Navigation"]').getBoundingClientRect().width) === want, expected);
    assert.equal(Math.round((await page.getByTestId("bar").boundingBox()).x), expected, "the bottom bar starts where the sidebar ends");
  };
  // A menu is on screen a moment before the focus moves into it. A key pressed in that moment still goes to its button,
  // where Enter closes the menu again, so the next key waits for the focus, as a person's does.
  const focusInMenu = (page) => page.waitForFunction(() => document.activeElement?.closest('[role="menu"]') != null);
  const collapse = async (page) => {
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await rail(page).waitFor();
    // Away from the button, so its tooltip is not in the way.
    await page.mouse.move(900, 500);
  };

  await check("sidebar: one button collapses it to icons and opens it again, the page takes the room, and the choice is remembered", async (page) => {
    await page.goto(start);
    await width(page, 256);
    await shot(page, "full");
    const button = page.getByRole("button", { name: "Collapse sidebar" });
    assert.equal(await button.getAttribute("aria-expanded"), "true");
    await button.focus();
    await page.keyboard.press("Enter");
    await rail(page).waitFor();
    await width(page, 64);
    const expand = page.getByRole("button", { name: "Expand sidebar" });
    assert.equal(await expand.getAttribute("aria-expanded"), "false");
    assert.equal(await expand.evaluate((node) => node === document.activeElement), true, "the button keeps the focus");
    await page.goto(start);
    await rail(page).waitFor();
    await width(page, 64);
    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await side(page).getByRole("tablist", { name: "Department" }).waitFor();
    await width(page, 256);
    await page.goto(start);
    await side(page).getByRole("tablist", { name: "Department" }).waitFor();
  }, wide);

  await check("sidebar: collapsed, every icon has a name, a tooltip and its count, and marks the open page", async (page) => {
    await page.goto(start);
    const full = await side(page).getByRole("navigation", { name: "Main" }).getByRole("link").count();
    await collapse(page);
    const nav = rail(page).getByRole("navigation", { name: "Main" });
    // More links, not fewer: the full list shows one department's agents at a time.
    assert.ok((await nav.getByRole("link").count()) >= full);
    for (const link of await nav.locator("a, button").all()) assert.ok((await link.getAttribute("aria-label"))?.trim(), "an icon without a name");
    const approvals = nav.getByRole("link", { name: /^Approvals\. Needs your decision/ });
    assert.equal(await approvals.getByTestId("badge-count").innerText(), "4");
    assert.equal(await nav.getByRole("link", { name: "Home" }).getAttribute("aria-current"), "page");
    await approvals.hover();
    await page.getByText("Approvals · 4 to decide").waitFor();
    await shot(page, "collapsed");
    // The last place in the list can be reached, though the list is taller than the screen.
    const workflows = nav.getByRole("link", { name: "Workflows" });
    await workflows.scrollIntoViewIfNeeded();
    await workflows.click();
    assert.equal(await at(page), "/app/workflows");
    await approvals.click();
    assert.equal(await at(page), "/app/approvals");
    assert.equal(await approvals.getAttribute("aria-current"), "page");
  }, wide);

  await check("sidebar: collapsed, an agent's portrait opens its overview, and pointing at it lists its work tabs", async (page) => {
    await page.goto(start);
    await collapse(page);
    const dispatch = rail(page).getByRole("link", { name: /^Dispatch/ });
    await dispatch.hover();
    const menu = page.getByRole("menu");
    await menu.getByRole("menuitem", { name: "Overview" }).waitFor();
    await shot(page, "agent");
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await shot(page, "agent-dark");
    await page.evaluate(() => document.documentElement.classList.remove("dark"));
    await menu.getByRole("menuitem", { name: /^Schedule/ }).click();
    assert.equal(await at(page), "/app/agents/dispatch/schedule");
    await menu.waitFor({ state: "detached" });
    assert.equal(await dispatch.getAttribute("aria-current"), "true");
    await page.mouse.move(900, 500);
    await dispatch.click();
    assert.equal(await at(page), "/app/agents/dispatch");
    assert.equal(await dispatch.getAttribute("aria-current"), "page");
    // Outside the plan: a portrait with a lock that explains the plan, not a link.
    await rail(page).getByRole("button", { name: /^Marketing: Upgrade/ }).waitFor();
  }, wide);

  await check("sidebar: collapsed, the keyboard reaches an agent's work tabs, Library and the other company", async (page) => {
    await page.goto(start);
    await collapse(page);
    const dispatch = rail(page).getByRole("link", { name: /^Dispatch/ });
    await dispatch.focus();
    await page.keyboard.press("ArrowDown");
    await page.getByRole("menuitem", { name: "Overview" }).waitFor();
    await focusInMenu(page);
    await page.keyboard.press("Escape");
    await page.getByRole("menu").waitFor({ state: "detached" });
    assert.equal(await dispatch.evaluate((node) => node === document.activeElement), true, "Escape gives the focus back");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => location.pathname === "/app/agents/dispatch");
    await rail(page).getByRole("button", { name: "Library" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Agreements" }).waitFor();
    await focusInMenu(page);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => location.pathname === "/app/agreements" || location.pathname === "/app/knowledge");
    await page.getByRole("menu").waitFor({ state: "detached" });
    await rail(page).getByRole("button", { name: /Switch company/ }).click();
    await page.getByRole("menuitemradio", { name: /Brightside/ }).click();
    await page.getByRole("heading", { name: /Brightside/ }).waitFor();
  }, wide);

  await check("sidebar: on a phone the menu is always the whole list, collapsed or not", async (page) => {
    await page.goto(start);
    await page.evaluate(() => localStorage.setItem("selestial.sidebar:u:a", JSON.stringify({ department: "operations", expanded: [], collapsed: true })));
    await page.goto(start);
    assert.equal(await page.getByRole("button", { name: /(Collapse|Expand) sidebar/ }).count(), 0);
    assert.equal(Math.round((await page.getByTestId("bar").boundingBox()).x), 0);
    await page.getByRole("button", { name: "Open menu" }).click();
    const drawer = page.getByRole("dialog", { name: "Menu" });
    await drawer.getByRole("tablist", { name: "Department" }).waitFor();
    await shot(page, "phone");
    await drawer.getByRole("link", { name: /^Calendar/ }).click();
    await drawer.waitFor({ state: "detached" });
    assert.equal(await at(page), "/app/calendar");
  }, phone);
}
