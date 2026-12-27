/**
 * What a person can't read or shouldn't see on a page: text under WCAG AA against the pixels really behind it, and
 * surfaces that stay light in the dark theme. Used by ./app.mjs when VISUAL_CONTRAST=1.
 *
 * The page is photographed with its text made transparent, so gradients, pictures, washes over washes and positioned
 * layers are all measured as drawn rather than guessed from class names. Disabled controls (which WCAG exempts), hidden
 * text and text that is clipped or covered are left out. An element marked `data-fixed-colors` shows something in its own
 * colours on purpose (a customer's booking page, an email as it arrives) and is left out with everything in it.
 */
import { createRequire } from "node:module";

const sharp = createRequire(import.meta.url)("sharp");

const luminance = ([r, g, b]) => {
  const part = (value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * part(r) + 0.7152 * part(g) + 0.0722 * part(b);
};
const ratio = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
const over = ([r, g, b, a], under) => [r, g, b].map((value, i) => value * a + under[i] * (1 - a));

/** Every visible piece of text with its box and colour, and every light opaque surface. Runs in the page. */
function collect() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const paint = canvas.getContext("2d", { willReadFrequently: true });
  const seen = new Map();
  const rgba = (color) => {
    if (!seen.has(color)) {
      paint.clearRect(0, 0, 1, 1);
      paint.fillStyle = "#000";
      paint.fillStyle = color;
      paint.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
      seen.set(color, [r, g, b, a / 255]);
    }
    return seen.get(color);
  };
  const faded = (element) => {
    let opacity = 1;
    for (let up = element; up; up = up.parentElement) opacity *= Number(getComputedStyle(up).opacity);
    return opacity;
  };
  const skip = (element) => element.closest("[data-fixed-colors], .sr-only, [disabled], [aria-disabled='true'], [data-disabled], [inert], noscript, script, style, option");
  const where = (element) => {
    const names = [];
    for (let up = element; up && names.length < 3; up = up.parentElement) names.push(`${up.tagName.toLowerCase()}.${(up.getAttribute("class") ?? "").slice(0, 170)}`);
    return names;
  };
  const texts = [];
  const add = (element, box, color, words, size, weight) => {
    const x = Math.max(0, box.left);
    const y = Math.max(0, box.top);
    const w = Math.min(window.innerWidth, box.right) - x;
    const h = Math.min(window.innerHeight, box.bottom) - y;
    if (w < 3 || h < 5) return;
    const top = document.elementsFromPoint(x + w / 2, y + h / 2);
    if (!top.length || !(top[0] === element || element.contains(top[0]) || top[0].contains(element) || getComputedStyle(element).pointerEvents === "none" || element.closest("svg"))) return;
    const [r, g, b, a] = rgba(color);
    const alpha = a * faded(element);
    if (alpha < 0.03) return;
    texts.push({ words: words.slice(0, 60), box: [x, y, w, h], color: [r, g, b, alpha], large: size >= 24 || (size >= 18.66 && weight >= 600), size, path: where(element) });
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const element = node.parentElement;
    const words = node.textContent.trim();
    if (!element || !words || skip(element)) continue;
    const style = getComputedStyle(element);
    if (style.visibility !== "visible" || style.display === "none") continue;
    if (style.backgroundClip === "text" || style.webkitBackgroundClip === "text") continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const box = [...range.getClientRects()].find((rect) => rect.width > 3 && rect.height > 5);
    if (box) add(element, box, element.closest("svg") ? style.fill : style.webkitTextFillColor || style.color, words, parseFloat(style.fontSize), Number(style.fontWeight));
  }
  for (const field of document.querySelectorAll("input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]), textarea")) {
    if (skip(field)) continue;
    const empty = !field.value;
    const words = field.value || field.placeholder;
    if (!words) continue;
    const style = getComputedStyle(field, empty ? "::placeholder" : undefined);
    const real = getComputedStyle(field);
    const box = field.getBoundingClientRect();
    add(field, new DOMRect(box.left + 8, box.top + 6, Math.min(80, box.width - 16), Math.min(24, box.height - 12)), style.color, `[field] ${words}`, parseFloat(real.fontSize), 400);
  }
  const surfaces = [];
  for (const element of document.querySelectorAll("body *")) {
    if (skip(element) && !element.matches("[disabled], [data-disabled]")) continue;
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    if (box.width * box.height < 500 || Math.min(box.width, box.height) < 14 || box.bottom < 0 || box.top > window.innerHeight || style.visibility !== "visible") continue;
    const shape = element instanceof SVGElement && !(element instanceof SVGSVGElement);
    const [r, g, b, a] = rgba(shape ? (style.fill.startsWith("url") || style.fill === "none" ? "transparent" : style.fill) : style.backgroundColor);
    // A gradient has no one colour: what it came out as is read from the picture.
    if (!shape && style.backgroundImage.includes("gradient") && box.width * box.height > 2000) {
      surfaces.push({ box: [box.left, box.top, box.width, box.height].map(Math.round), drawn: true, words: (element.textContent ?? "").trim().slice(0, 40), path: where(element) });
      continue;
    }
    if (a * faded(element) < 0.6 || Math.min(r, g, b) < 170) continue;
    surfaces.push({ box: [box.left, box.top, box.width, box.height].map(Math.round), color: [r, g, b], shape, words: (element.textContent ?? "").trim().slice(0, 40), path: where(element) });
  }
  return { texts, surfaces };
}

export async function audit(page) {
  // The whole page at once: fixed headers and floating parts would otherwise cover a different part of each screenful.
  const before = page.viewportSize();
  const height = await page.evaluate(() => Math.max(window.innerHeight, ...[document.documentElement, ...document.querySelectorAll("main, [data-scroll]")].map((element) => element.scrollHeight)));
  await page.setViewportSize({ width: before.width, height: Math.min(6000, height) });
  await page.waitForTimeout(150);
  const { texts, surfaces } = await page.evaluate(collect);
  const hide = await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; animation-play-state: paused !important; caret-color: transparent !important; } *:not(svg):not(svg *), *::placeholder { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; text-decoration-color: transparent !important; } svg text, svg tspan { fill: transparent !important; }" });
  const { data, info } = await sharp(await page.screenshot({ scale: "css" })).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  await hide.evaluate((node) => node.remove());
  await page.setViewportSize(before);
  const weak = [];
  for (const text of texts) {
    const [x, y, w, h] = text.box.map(Math.round);
    const ratios = [];
    let sample = null;
    for (let row = 1; row < 6; row++) for (let column = 1; column < 10; column++) {
      const px = Math.min(info.width - 1, x + Math.round((w * column) / 10));
      const py = Math.min(info.height - 1, y + Math.round((h * row) / 6));
      const at = (py * info.width + px) * 3;
      const under = [data[at], data[at + 1], data[at + 2]];
      ratios.push([ratio(over(text.color, under), under), under]);
    }
    ratios.sort((a, b) => a[0] - b[0]);
    const [value, under] = ratios[Math.floor(ratios.length / 2)];
    sample = under;
    if (value < (text.large ? 3 : 4.5)) weak.push({ ratio: Math.round(value * 100) / 100, need: text.large ? 3 : 4.5, words: text.words, size: text.size, color: text.color.map((v) => Math.round(v * 100) / 100), under: sample, path: text.path });
  }
  const light = surfaces.filter((surface) => {
    if (!surface.drawn) return true;
    const [x, y, w, h] = surface.box;
    const found = [];
    for (let row = 1; row < 8; row++) for (let column = 1; column < 8; column++) {
      const px = Math.round(x + (w * column) / 8);
      const py = Math.round(y + (h * row) / 8);
      if (px < 0 || py < 0 || px >= info.width || py >= info.height) continue;
      const at = (py * info.width + px) * 3;
      found.push([data[at], data[at + 1], data[at + 2]]);
    }
    found.sort((a, b) => luminance(a) - luminance(b));
    surface.color = found[Math.floor(found.length / 2)];
    return found.length > 0 && luminance(surface.color) > 0.4;
  });
  return { checked: texts.length, weak, light };
}
