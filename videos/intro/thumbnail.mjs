/* Draws thumbnail.html into dist/thumbnail.jpg at 2560×1440, twice YouTube's 1280×720 and under its 2 MB limit. */
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const here = path.dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ["--allow-file-access-from-files", "--force-color-profile=srgb"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
page.on("pageerror", (error) => {
  console.error(error);
  process.exit(1);
});
await page.goto(pathToFileURL(path.join(here, "thumbnail.html")).href);
await page.evaluate(() => window.READY);
const out = path.join(here, "dist", "thumbnail.jpg");
await page.screenshot({ path: out, type: "jpeg", quality: 95 });
await browser.close();
console.log(out);
