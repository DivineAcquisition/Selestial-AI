/*
 * Draws the still images that go with the film, from the film's own scenes:
 *   dist/covers/youtube-*.jpg   1920×1080, under YouTube's 2 MB limit; it puts the length in the bottom right corner
 *   dist/covers/shorts-*.jpg    1080×1920, for Shorts, Reels and TikTok; profile grids show the middle, y 240 to 1680
 *   dist/thumbnail.jpg          2560×1440, the star on its own, from thumbnail.html
 *
 *   node videos/intro-9pm/covers.mjs          all of them
 *   node videos/intro-9pm/covers.mjs team     only those with "team" in the name
 */
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const here = path.dirname(fileURLToPath(import.meta.url));
const only = process.argv[2] ?? "";
mkdirSync(path.join(here, "dist", "covers"), { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--allow-file-access-from-files", "--force-color-profile=srgb"] });

async function draw(file, source, { width, height, scale = 1 }, prepare, arg) {
  if (!file.includes(only)) return;
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
  page.on("pageerror", (error) => {
    console.error(error);
    process.exit(1);
  });
  await page.goto(pathToFileURL(path.join(here, source)).href.replace("%3F", "?"));
  if (prepare) await page.evaluate(prepare, arg);
  await page.evaluate(async () => {
    await document.fonts.load("640 100px Inter");
    await document.fonts.ready;
    await Promise.all([...document.images].map((img) => img.decode()));
  });
  const out = path.join(here, "dist", file);
  await page.screenshot({ path: out, type: "jpeg", quality: 95 });
  await page.close();
  console.log(out);
}

/** Stops the film at `time`, keeps only what `keep` names, and lays the cover's own words and pieces on top. */
function compose({ time, keep, css, html }) {
  window.FILM.seek(time);
  const parts = window.PARTS;
  const pieces = {
    faces: ["sales", "dispatch", "customer-care", "quality", "retention", "recruiter", "prospector", "marketing"].map((id) => parts.face(id, 100)).join(""),
    decision: parts.decision(),
    check: parts.icon("check", 100, "currentColor", 3.2),
  };
  document.head.insertAdjacentHTML(
    "beforeend",
    `<style>
      #front { display: none; }
      .cam > *${keep ? `:not(${keep})` : ""} { display: none !important; }
      #cover { position: absolute; inset: 0; }
      #cover > * { position: absolute; }
      ${css}
    </style>`,
  );
  document.getElementById("stage").insertAdjacentHTML("beforeend", `<div id="cover">${html.replace(/\{(\w+)\}/g, (_, name) => pieces[name])}</div>`);
}

const COVERS = {
  // The opening: one phone, everything on it.
  "9pm": {
    time: 8.7,
    keep: "#phone1",
    html: '<div class="t white a">It’s 9 PM.</div><div class="t b">And it’s all<br class="w" /> waiting on you.</div>',
    css: ".b { color: #c3b3ff; }",
    wide: `
      #phone1 { margin-left: 40px; }
      #stars { mask-image: linear-gradient(90deg, transparent 960px, #000 1040px); }
      .a { left: 150px; top: 300px; font-size: 204px; }
      .b { left: 160px; top: 560px; font-size: 90px; font-weight: 580; line-height: 1.1; }`,
    tall: `
      br.w { display: none; }
      #phone1 { margin-top: 150px; }
      #stars { mask-image: linear-gradient(#000 250px, transparent 300px 670px, #000 720px); }
      .t { width: 100%; text-align: center; }
      .a { top: 306px; font-size: 226px; }
      .b { top: 584px; font-size: 70px; font-weight: 560; letter-spacing: -0.035em; }`,
  },
  // Who they are.
  team: {
    time: 24,
    html: '<div class="t a">Your AI <br class="n" /><em>office team.</em></div><div class="faces">{faces}</div><div class="t b">For cleaning companies</div>',
    css: `
      #stars { display: none; }
      .t { width: 100%; text-align: center; }
      .b { color: #5e5872; font-weight: 500; letter-spacing: -0.03em; }
      .faces { display: flex; flex-wrap: wrap; justify-content: center; }
      .faces img { width: var(--d) !important; height: var(--d) !important; border: 9px solid #fff; box-shadow: 0 34px 60px -26px rgba(58, 38, 176, 0.55); }`,
    wide: `
      br.n { display: none; }
      .a { top: 232px; font-size: 168px; }
      .faces { --d: 196px; left: 0; right: 0; top: 500px; }
      .faces img + img { margin-left: -20px; }
      .b { top: 776px; font-size: 64px; }`,
    tall: `
      .a { top: 280px; font-size: 176px; }
      .faces { --d: 254px; left: 40px; right: 40px; top: 706px; gap: 24px 32px; }
      .b { top: 1576px; font-size: 68px; }`,
  },
  // One problem, dealt with.
  covered: {
    time: 38.9,
    keep: "#offer",
    html: '<div class="t a">Cleaner<br />called out?</div><div class="pill">{check}<span>Covered.</span></div>',
    css: `
      #stars { display: none; }
      .pill { display: flex; align-items: center; color: #06603f; background: #dcf6e9; border: 5px solid #8fdcbb; font-weight: 660; letter-spacing: -0.045em; line-height: 1; box-shadow: 0 50px 80px -44px rgba(6, 96, 63, 0.5); }`,
    wide: `
      #offer { margin-left: -140px; }
      .a { left: 150px; top: 232px; font-size: 178px; }
      .pill { left: 158px; top: 664px; font-size: 122px; padding: 36px 62px 42px 46px; gap: 28px; border-radius: 50px; }
      .pill svg { width: 108px; height: 108px; }`,
    tall: `
      #offer { zoom: 1.0; margin-top: 90px; }
      .a { width: 100%; text-align: center; top: 270px; font-size: 180px; }
      .pill { left: 50%; transform: translateX(-50%); top: 672px; font-size: 104px; padding: 26px 52px 32px 38px; gap: 22px; border-radius: 44px; }
      .pill svg { width: 92px; height: 92px; }`,
  },
  // Who decides.
  decision: {
    time: 8.7,
    html: '<div class="t white a">Maria wants<br class="n" /> <em>20% off.</em></div><div class="ask">{decision}</div><div class="t b">It asks you first.</div>',
    css: `
      .t { width: 100%; text-align: center; }
      .b { color: #fff; font-weight: 580; }
      .ask .d2 { display: none; }
      .ask .card { box-shadow: 0 70px 130px -40px rgba(4, 2, 24, 0.9); }`,
    wide: `
      br.n { display: none; }
      #stars { transform: translateX(-60px); mask-image: linear-gradient(transparent 380px, #000 440px 780px, transparent 820px); }
      .a { top: 164px; font-size: 158px; }
      .ask { left: 50%; top: 402px; transform: translateX(-50%); }
      .b { top: 848px; font-size: 84px; }`,
    tall: `
      #stars { mask-image: linear-gradient(#000 250px, transparent 300px 830px, #000 880px 1400px, transparent 1440px 1600px, #000 1660px); }
      .a { top: 304px; font-size: 176px; }
      .ask { left: 100px; top: 800px; }
      .b { top: 1452px; font-size: 104px; }`,
  },
};

const jobs = [() => draw("thumbnail.jpg", "thumbnail.html", { width: 1280, height: 720, scale: 2 })];
for (const [name, { time, keep, css, html, wide, tall }] of Object.entries(COVERS)) {
  jobs.push(() => draw(`covers/youtube-${name}.jpg`, "film.html", { width: 1920, height: 1080 }, compose, { time, keep, html, css: css + wide }));
  jobs.push(() => draw(`covers/shorts-${name}.jpg`, "film.html?tall", { width: 1080, height: 1920 }, compose, { time, keep, html, css: css + tall }));
}
for (const job of jobs) await job();
await browser.close();
