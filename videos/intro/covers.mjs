/*
 * Draws the still images that go with the film:
 *   dist/thumbnail.jpg       for YouTube, from thumbnail.html; 2560×1440 and under YouTube's 2 MB limit
 *   dist/cover-vertical.jpg  for Reels, 1080×1920: the film's opening scene with its first line set large
 */
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const here = path.dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--allow-file-access-from-files", "--force-color-profile=srgb"] });

async function draw(file, source, { width, height, scale = 1 }, prepare) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
  page.on("pageerror", (error) => {
    console.error(error);
    process.exit(1);
  });
  await page.goto(pathToFileURL(path.join(here, source)).href.replace("%3F", "?"));
  await page.evaluate(async () => {
    await document.fonts.load("640 100px Inter");
    await document.fonts.ready;
    await Promise.all([...document.images].map((img) => img.decode()));
  });
  if (prepare) await page.evaluate(prepare);
  const out = path.join(here, "dist", file);
  await page.screenshot({ path: out, type: "jpeg", quality: 95 });
  await page.close();
  console.log(out);
}

/** The night scene, moved down for the headline. Profile grids show the middle 3:4, y 240 to 1680. */
function cover() {
  window.FILM.seek(8.7);
  const style = document.createElement("style");
  style.textContent = `
    #n3, .fl { display: none !important; }
    #phone1 { margin-top: 150px; }
    #stars { mask-image: linear-gradient(#000 250px, transparent 300px 670px, #000 720px); }
    #hook { top: 306px; font-size: 226px; }
    #line { top: 584px; font-size: 70px; font-weight: 560; letter-spacing: -0.035em; color: #c3b3ff; }`;
  document.head.append(style);
  document.querySelector("#night .cam").insertAdjacentHTML("beforeend", '<div class="t white mid" id="hook">It’s 9 PM.</div><div class="t mid" id="line">And it’s all waiting on you.</div>');
}

await Promise.all([
  draw("thumbnail.jpg", "thumbnail.html", { width: 1280, height: 720, scale: 2 }),
  draw("cover-vertical.jpg", "film.html?tall", { width: 1080, height: 1920 }, cover),
]);
await browser.close();
