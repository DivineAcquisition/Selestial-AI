/**
 * Every sign-in screen (src/components/auth) and the first company screen, at a small phone, a phone and a desktop:
 * signing in, creating an account question by question, the codes, a reset, an invitation and the pages for a link that
 * can't be used. Built like ./app.mjs: Vite over stand-ins (./mocks/clerk-auth.tsx for the sign-in service), the app's own
 * stylesheet, made-up people from ./auth-entry.tsx. Nothing signs in and nothing leaves this machine.
 *
 *   node tests/visual/auth.mjs <screenshot-directory>
 *
 * It fails on a page error, a screen wider than its viewport, or an answer that doesn't lead where it should.
 */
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
if (!shots) throw new Error("Usage: node tests/visual/auth.mjs <screenshot-directory>");
mkdirSync(shots, { recursive: true });
const out = mkdtempSync(path.join(tmpdir(), "auth-"));

await build({
  root: here,
  logLevel: "warn",
  configFile: false,
  define: { "process.env.NODE_ENV": JSON.stringify("development"), "process.env": "{}" },
  resolve: {
    alias: [
      { find: /^@\//, replacement: `${path.join(root, "src")}/` },
      { find: /^convex\/react$/, replacement: path.join(here, "mocks/convex-react.tsx") },
      { find: /^next\/navigation$/, replacement: path.join(mocks, "next-navigation.ts") },
      { find: /^next\/link$/, replacement: path.join(mocks, "next-link.tsx") },
      { find: /^next\/image$/, replacement: path.join(mocks, "next-image.tsx") },
      { find: /^@clerk\/nextjs$/, replacement: path.join(here, "mocks/clerk-auth.tsx") },
      { find: /^@stripe\/stripe-js$/, replacement: path.join(here, "mocks/stripe-js.ts") },
      { find: /^@stripe\/react-stripe-js$/, replacement: path.join(here, "mocks/react-stripe-js.tsx") },
    ],
  },
  build: { outDir: out, emptyOutDir: false, minify: false, sourcemap: false, rollupOptions: { input: path.join(here, "auth-entry.tsx"), output: { entryFileNames: "app.js", format: "es" } } },
});
const css = path.join(root, "src/app/globals.css");
writeFileSync(path.join(out, "app.css"), (await postcss([tailwind({ base: root })]).process(readFileSync(css, "utf8"), { from: css })).css);

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:,"><link rel="stylesheet" href="/app.css">
<style>@font-face { font-family: "Inter Variable"; src: url("/font.woff2") format("woff2"); font-weight: 100 900; font-display: block; }
:root { --font-sans: "Inter Variable"; --font-mono: ui-monospace, monospace; }</style></head>
<body class="bg-background font-sans text-foreground antialiased"><div id="root"></div>
<script type="module" src="/app.js"></script></body></html>`;

const TYPES = { ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2" };
const server = createServer((request, response) => {
  const name = new URL(request.url ?? "/", "http://x").pathname;
  if (name === "/font.woff2") {
    response.writeHead(200, { "content-type": "font/woff2" });
    response.end(readFileSync(path.join(root, "src/fonts/InterVariable.woff2")));
    return;
  }
  const file = name.slice(1);
  const built = path.join(out, path.normalize(file));
  const pub = path.join(root, "public", path.normalize(file));
  const found = file && existsSync(built) ? built : file && existsSync(pub) && path.extname(file) ? pub : null;
  if (found) {
    response.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
    response.end(readFileSync(found));
    return;
  }
  response.writeHead(200, { "content-type": "text/html" });
  response.end(html);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const ONLY = process.env.SCREENS ? process.env.SCREENS.split(",") : null;
const SCREENS = ["assistant", "assistant-two", "assistant-unknown", "assistant-approve", "login", "login-filled", "login-error", "login-checking", "login-ended", "login-invited", "login-second", "signup", "signup-exists", "signup-password", "signup-you", "signup-google", "signup-partner", "check-email", "check-email-typed", "check-email-refused", "check-email-lost", "phone", "phone-typo", "phone-taken", "phone-code", "phone-refused", "phone-reloaded", "phone-done", "phone-google", "verified", "link-expired", "google-return", "google-continue", "forgot", "reset-code", "reset-password", "reset-start", "reset-done", "callback", "error", "invite", "invite-signed-in", "invite-wrong", "invite-ended", "partner-invite", "company", "company-invited"].filter((name) => !ONLY || ONLY.includes(name));
const SIZES = [["320", { width: 320, height: 640 }], ["390", { width: 390, height: 844 }], ["1440", { width: 1440, height: 900 }]];
/** What a person does to get to a screen that isn't where its page starts. */
const DO = {
  "assistant-approve": async (page) => {
    // The two logos are the same size.
    const [theirs, ours] = await Promise.all(["assistant", "selestial"].map((logo) => page.locator(`[data-logo=${logo}]`).boundingBox()));
    if (theirs.width !== ours.width || theirs.height !== ours.height || theirs.y !== ours.y) throw new Error("the logos aren't the same size");
    // Read-only to begin with, and no approval on the page until the person has chosen.
    if (await page.getByRole("checkbox", { name: "Save a draft objective" }).isChecked()) throw new Error("writing was already allowed");
    if (await page.getByText("own approval form").count()) throw new Error("the approval was open before anything was chosen");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByRole("heading", { name: /Approve the sign-in/ }).waitFor();
  },
  "login-filled": async (page) => {
    await page.getByLabel("Email").fill("rae@harborclean.example");
    await page.getByLabel("Password", { exact: true }).fill("a long enough one");
  },
  "login-error": async (page) => {
    await DO["login-filled"](page);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByRole("alert").first().waitFor();
  },
  "login-checking": async (page) => {
    await DO["login-filled"](page);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
  },
  "login-second": async (page) => {
    await DO["login-checking"](page);
    await page.getByRole("heading", { name: /Confirm it is you/ }).waitFor();
    await page.getByLabel("Code").fill("4242");
  },
  "signup-password": async (page) => {
    await page.getByLabel("Work email").fill("rae@harborclean.example");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByRole("heading", { name: /Pick a password/ }).waitFor();
    await page.getByLabel("Password", { exact: true }).fill("long one");
  },
  "signup-you": async (page) => {
    await DO["signup-password"](page);
    await page.getByLabel("Password", { exact: true }).fill("a long enough one 9");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByRole("heading", { name: /And who are you/ }).waitFor();
    if (!(await page.getByRole("button", { name: "Create account" }).isDisabled())) throw new Error("an account could be created without a name, a birth date and the agreement");
    // One name isn't enough to make an account, and the service says so only after the email is confirmed: it is said here.
    await page.getByLabel("Date of birth").fill("1985-04-02");
    await page.getByRole("checkbox").check();
    await page.getByLabel("Full name").fill("Rae");
    await page.getByLabel("Full name").blur();
    await page.getByRole("alert").filter({ hasText: "Add your last name too." }).waitFor();
    if (!(await page.getByRole("button", { name: "Create account" }).isDisabled())) throw new Error("an account could be sent off without a last name");
    await page.getByLabel("Full name").fill("Rae Morgan");
    if (await page.getByRole("alert").filter({ hasText: /last name/ }).count()) throw new Error("the last name was given, and still asked for");
    if (await page.getByRole("button", { name: "Create account" }).isDisabled()) throw new Error("everything was answered, and the account still could not be created");
    await page.getByRole("checkbox").uncheck();
    await page.getByLabel("Date of birth").fill("");
  },
  "signup-exists": async (page) => {
    await DO["signup-you"](page);
    await page.getByLabel("Date of birth").fill("1985-04-02");
    await page.getByRole("checkbox").click();
    await page.getByRole("button", { name: "Create account" }).click();
    // Refused for the email: back where the email is, with a way on.
    await page.getByRole("link", { name: "reset your password" }).waitFor();
    if ((await page.getByLabel("Work email").inputValue()) !== "rae@harborclean.example") throw new Error("the email was cleared");
  },
  "signup-google": async (page) => {
    await page.getByTestId("google-choice").click();
    await page.getByRole("heading", { name: /Before you go to Google/ }).waitFor();
    if (!(await page.getByTestId("google").isDisabled())) throw new Error("Google opened before the birth date and the agreement");
    // Back, and forward again, the way a browser does it.
    await page.goBack();
    await page.getByLabel("Work email").waitFor();
    await page.goForward();
    await page.getByRole("heading", { name: /Before you go to Google/ }).waitFor();
  },
  "check-email-typed": async (page) => page.getByLabel("Code").fill("4242"),
  "check-email-refused": async (page) => {
    await page.getByLabel("Code").fill("000000");
    await page.getByRole("button", { name: "Confirm email" }).click();
    await page.getByRole("alert").first().waitFor();
  },
  "phone-typo": async (page) => {
    await page.getByLabel("Mobile number").fill("555 0123");
    await page.getByRole("button", { name: "Text me a code" }).click();
    await page.getByText("Enter a mobile number with its area code.").waitFor();
  },
  "phone-taken": async (page) => {
    await page.getByLabel("Mobile number").fill("(512) 555-0123");
    await page.getByRole("button", { name: "Text me a code" }).click();
    await page.getByText("already on another account").waitFor();
  },
  "phone-code": async (page) => {
    await page.getByLabel("Mobile number").fill("512.555.0123");
    await page.getByRole("button", { name: "Text me a code" }).click();
    await page.getByRole("heading", { name: "Check your phone." }).waitFor();
    await page.getByText("(512) 555-0123").waitFor();
    if (!(await page.getByRole("button", { name: /Send a new code in \d+s/ }).isDisabled())) throw new Error("a second code could be asked for straight away");
    if (!(await page.getByRole("button", { name: "Confirm phone" }).isDisabled())) throw new Error("the phone could be confirmed without a code");
  },
  "phone-refused": async (page) => {
    await DO["phone-code"](page);
    await page.getByLabel("Code").fill("000000");
    await page.getByRole("button", { name: "Confirm phone" }).click();
    await page.getByText("Check the newest text").waitFor();
    if ((await page.title()) === "finalized") throw new Error("a wrong code opened the account");
  },
  // The number is kept over a reload; a different one can still be given.
  "phone-reloaded": async (page) => {
    await page.getByRole("heading", { name: "Check your phone." }).waitFor();
    await page.getByRole("button", { name: "Use a different one" }).click();
    if ((await page.getByLabel("Mobile number").inputValue()) !== "(512) 555-0123") throw new Error("the number was not kept");
  },
  "phone-done": async (page) => {
    await DO["phone-code"](page);
    await page.getByLabel("Code").fill("424242");
    await page.getByRole("button", { name: "Confirm phone" }).click();
    await page.waitForFunction(() => document.title === "finalized", undefined, { timeout: 5000 });
  },
  "reset-password": async (page) => {
    await page.getByLabel("Reset code").fill("424242");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByLabel("New password").waitFor();
  },
  "invite-wrong": async (page) => {
    await page.getByRole("button", { name: "Accept invitation" }).click();
    await page.getByText("This invitation is for a different email").waitFor();
  },
};
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const ADDRESS = { "login-ended": "/login?reason=session", "login-invited": "/login?next=%2Finvite%2Fabc.def", "signup-partner": "/signup?next=%2Fpartners%2Fapply", "link-expired": "/auth/verify?__clerk_status=expired", error: "/auth/error?reason=used" };
const problems = [];
const todo = SCREENS.flatMap((screen) => SIZES.map(([size, viewport]) => ({ screen, size, viewport })));
async function draw() {
  for (let next = todo.shift(); next; next = todo.shift()) {
    const { screen, size, viewport } = next;
    
    const context = await browser.newContext({ viewport, deviceScaleFactor: 2, timezoneId: "America/New_York" });
    const page = await context.newPage();
    page.on("pageerror", (error) => problems.push(`${screen}@${size}: ${error.message}`));
    const address = ADDRESS[screen] ?? "/login";
    await page.goto(`${base}${address}${address.includes("?") ? "&" : "?"}screen=${screen}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(400);
    try {
      await DO[screen]?.(page);
    } catch (error) {
      problems.push(`${screen}@${size}: ${error.message.split("\n")[0]}`);
    }
    await page.waitForTimeout(700);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (wide > 1) problems.push(`${screen}@${size}: ${wide}px wider than the viewport`);
    await page.screenshot({ path: path.join(shots, `${screen}-${size}.png`), fullPage: true });
    await context.close();
  }
}
await Promise.all(Array.from({ length: 4 }, draw));
await browser.close();
server.close();
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`Wrote ${SCREENS.length * SIZES.length} screenshots to ${shots}`);
