/**
 * Turns a page of the running app into a still, self-contained copy for ../screens: its own markup, styles, fonts and pictures, no scripts.
 *
 *   import { snap } from "./snap.mjs";  await snap(page, "inbox-draft", new URL("../screens", import.meta.url).pathname);
 *
 * `page` is a Playwright page showing the app exactly as it should be filmed. Always use the demo company, never a real account.
 */
import { createHash } from "node:crypto"; import { existsSync, mkdirSync, writeFileSync } from "node:fs";
const name12 = (b) => createHash("sha1").update(b).digest("hex").slice(0, 12);
export async function snap(page, name, out) {
  mkdirSync(`${out}/assets`, { recursive: true }); const site = new URL(page.url()).origin;
  await page.mouse.move(0, 0); await page.evaluate(() => document.activeElement?.blur?.());
  const got = await page.evaluate(() => {
    const css = [...document.styleSheets].map((s) => { try { return [...s.cssRules].map((r) => r.cssText).join("\n").replace(/url\("?([^")]+)"?\)/g, (all, u) => (/^(data:|blob:|#)/.test(u) ? all : `url("${new URL(u, s.href ?? location.href).href}")`)); } catch { return ""; } }).join("\n");
    document.querySelectorAll("*").forEach((e) => { if (e.scrollTop || e.scrollLeft) e.setAttribute("data-scroll", `${e.scrollLeft},${e.scrollTop}`); });
    document.querySelectorAll("input,textarea,select").forEach((e) => { if (e.tagName === "TEXTAREA") e.textContent = e.value; else if (e.type === "checkbox" || e.type === "radio") e.toggleAttribute("checked", e.checked); else if (e.tagName === "INPUT") e.setAttribute("value", e.value); else [...e.options].forEach((o) => o.toggleAttribute("selected", o.selected)); });
    const root = document.documentElement.cloneNode(true), attrs = (e) => [...e.attributes].map((a) => `${a.name}="${a.value.replace(/"/g, "&quot;")}"`).join(" ");
    root.querySelectorAll("script,link,style,noscript,template,nextjs-portal,next-route-announcer,meta,title").forEach((e) => e.remove());
    root.querySelectorAll("img").forEach((i) => { i.removeAttribute("srcset"); i.removeAttribute("loading"); const u = new URL(i.getAttribute("src"), location.href); i.setAttribute("src", u.pathname === "/_next/image" ? u.searchParams.get("url") : u.pathname + u.search); });
    const body = root.querySelector("body"); return { css, attrs: attrs(root), battrs: attrs(body), html: body.innerHTML, y: scrollY };
  });
  const seen = new Map(), keep = async (path) => {
    if (/^(data:|blob:|#)/.test(path)) return path; const url = new URL(path.replace(/&amp;/g, "&"), site); if (url.origin !== site) return path;
    if (!seen.has(url.href)) { const r = await fetch(url); if (!r.ok) throw new Error(`${name}: ${url.pathname} is missing`); const buf = Buffer.from(await r.arrayBuffer()), f = `assets/${name12(buf)}.${url.pathname.split(".").pop().slice(0, 5)}`; if (!existsSync(`${out}/${f}`)) writeFileSync(`${out}/${f}`, buf); seen.set(url.href, f); }
    return seen.get(url.href);
  };
  let { css, html } = got;
  for (const m of new Set([...css.matchAll(/url\("?([^")]+)"?\)/g)].map((x) => x[1]))) { const f = (await keep(m)).replace("assets/", ""); css = css.replaceAll(`url("${m}")`, `url("${f}")`).replaceAll(`url(${m})`, `url("${f}")`); }
  for (const m of new Set([...html.matchAll(/<img[^>]*\ssrc="([^"]+)"/g)].map((x) => x[1]))) html = html.replaceAll(`src="${m}"`, `src="${await keep(m)}"`);
  const sheet = `assets/${name12(css)}.css`; writeFileSync(`${out}/${sheet}`, css);
  writeFileSync(`${out}/${name}.html`, `<!doctype html><html ${got.attrs}><head><meta charset="utf-8"><link rel="stylesheet" href="${sheet}"></head><body ${got.battrs}>${html}<script>document.querySelectorAll("[data-scroll]").forEach((e)=>{const[x,y]=e.dataset.scroll.split(",");e.scrollLeft=+x;e.scrollTop=+y});scrollTo(0,${got.y})</script></body></html>`);
}
