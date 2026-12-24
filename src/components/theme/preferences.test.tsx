import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { parseTheme, resolveDark, ThemeOptions, ThemePreferences, ThemeToggle } from "./preferences";
import { THEME_KEY, THEME_OWNED, THEME_SCRIPT } from "./script";

/** Runs the pre-paint script against a stand-in page and reports what it did to <html>. */
function runScript(stored: string | null, systemDark: boolean, storageThrows = false, pathname = "/app/inbox") {
  const classes = new Set<string>();
  const attributes = new Map<string, string>();
  const root = { classList: { add: (name: string) => classes.add(name) }, setAttribute: (name: string, value: string) => attributes.set(name, value) };
  const localStorage = {
    getItem: (key: string) => {
      if (storageThrows) throw new Error("blocked");
      return key === THEME_KEY ? stored : null;
    },
  };
  const window = { matchMedia: () => ({ matches: systemDark }) };
  new Function("document", "localStorage", "window", "location", THEME_SCRIPT)({ documentElement: root }, localStorage, window, { pathname });
  return { dark: classes.has("dark"), owned: attributes.has(THEME_OWNED) };
}

describe("theme preference", () => {
  it("accepts the saved choice and treats anything else as light", () => {
    expect(["dark", "system", "light", null, "black", ""].map(parseTheme)).toEqual(["dark", "system", "light", "light", "light", "light"]);
  });

  it("follows the device only when asked to", () => {
    expect(resolveDark("dark", false)).toBe(true);
    expect(resolveDark("light", true)).toBe(false);
    expect(resolveDark("system", true)).toBe(true);
    expect(resolveDark("system", false)).toBe(false);
  });

  it("the pre-paint script agrees with the preference for every stored value", () => {
    for (const stored of ["dark", "system", "light", null, "black"]) {
      for (const systemDark of [false, true]) {
        const expected = resolveDark(parseTheme(stored), systemDark);
        expect(runScript(stored, systemDark), `${stored} / system dark ${systemDark}`).toEqual({ dark: expected, owned: expected });
      }
    }
  });

  it("the pre-paint script only touches the workspace and HQ", () => {
    for (const pathname of ["/app", "/app/approvals", "/sales", "/sales/contacts"]) expect(runScript("dark", true, false, pathname), pathname).toEqual({ dark: true, owned: true });
    for (const pathname of ["/", "/salesperson", "/pricing", "/login", "/work/jobs", "/staff", "/apply/x", "/application"]) {
      expect(runScript("dark", true, false, pathname), pathname).toEqual({ dark: false, owned: false });
    }
  });

  it("the pre-paint script leaves the page light when storage is blocked", () => {
    expect(runScript("dark", true, true)).toEqual({ dark: false, owned: false });
  });

  it("renders without storage or a browser, light chosen", () => {
    const html = renderToStaticMarkup(
      <>
        <ThemePreferences />
        <ThemeToggle />
        <ThemeOptions />
      </>,
    );
    expect(html.match(/type="radio"/g)).toHaveLength(3);
    expect(html).toContain("Theme on this device");
    expect(html).toContain("Match this device");
    expect(html).toMatch(/<input[^>]*checked=""[^>]*value="light"/);
    expect(html).toContain('aria-label="Switch to dark theme"');
  });
});
