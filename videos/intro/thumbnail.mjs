/* Draws thumbnail.html: the YouTube thumbnail (2560×1440, under YouTube's 2 MB limit) and the Reels cover (1080×1920). */
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const here = path.dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ["--allow-file-access-from-files", "--force-color-profile=srgb"] });
for (const { file, query, viewport, deviceScaleFactor } of [
  { file: "thumbnail.jpg", query: "", viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 },
  { file: "cover-vertical.jpg", query: "?tall", viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 },
]) {
  const page = await browser.newPage({ viewport, deviceScaleFactor });
  page.on("pageerror", (error) => {
    console.error(error);
    process.exit(1);
  });
  await page.goto(pathToFileURL(path.join(here, "thumbnail.html")).href + query);
  await page.evaluate(() => window.READY);
  const out = path.join(here, "dist", file);
  await page.screenshot({ path: out, type: "jpeg", quality: 95 });
  await page.close();
  console.log(out);
}
await browser.close();
