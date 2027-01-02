// Light "aura" ad set. Run from this folder: node build.mjs
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
const { chromium } = createRequire(import.meta.url)('playwright');
const here = import.meta.dirname, root = path.join(here, '../../..');
const b64 = (f, type) => `data:${type};base64,` + fs.readFileSync(path.join(root, f)).toString('base64');
const font = b64('src/fonts/InterVariable.woff2', 'font/woff2');
const logo = b64('public/brand/selestial-logo-white.svg', 'image/svg+xml');

// Selestial purples only (src/app/globals.css): #6838ef brand, #5126c7 deep,
// #b39eff and #eee8ff light, #1b0e45 dark. Each ad orders the same ramp differently.
const P = { mist:'#eee8ff', lilac:'#b39eff', bright:'#7a4ff2', brand:'#6838ef', deep:'#5126c7', night:'#1b0e45' };
const ramp = (names) => names.split(' ').map((n) => P[n]);
const auras = {
  dusk:  ramp('mist lilac brand deep night deep lilac mist'),
  tide:  ramp('mist lilac bright night night brand lilac mist'),
  ember: ramp('lilac brand deep night night deep brand lilac'),
  moss:  ramp('mist lilac brand deep night brand lilac mist'),
  iris:  ramp('mist lilac brand deep night deep bright mist'),
};

const ads = [
  { id:'1-ai-team', seed:4, aura:'dusk',  lines:['Your back office,','run by an'],  accent:'AI team.', sub:'We set it up for your cleaning company.' },
  { id:'2-nine-pm', seed:11, aura:'tide',  lines:['The 9 PM lead','still gets'],     accent:'an answer.', sub:'Your AI sales rep replies, quotes and follows up.' },
  { id:'3-call-out', seed:7, aura:'ember', lines:['A 7 AM call-out,','without the'], accent:'group text.', sub:'Open visits go to your cleaners in your order.' },
  { id:'4-hiring', seed:19, aura:'moss',  lines:['Stop reading','applications'],     accent:'at midnight.', sub:'Applicants screened, interviews booked for you.' },
  { id:'5-approve', seed:23, aura:'iris', lines:['We do the work.','You make'],      accent:'the calls.', sub:'Your AI team acts. You approve what matters.' },
];
const sizes = { '1080x1350': [1080,1350], '1080x1080': [1080,1080] };

function html(ad, w, h) {
  const sq = w === h, ramp = auras[ad.aura], panelH = sq ? 540 : 600;
  return `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:I;src:url(${font}) format('woff2');font-weight:100 900}
*{margin:0;padding:0;box-sizing:border-box}
body{width:${w}px;height:${h}px;background:#fbfaf8;font-family:I;font-optical-sizing:auto;overflow:hidden;position:relative;-webkit-font-smoothing:antialiased}
.panel{position:absolute;left:72px;right:72px;top:72px;height:${panelH}px;border-radius:40px;overflow:hidden;background:#1b0e45}
.panel canvas{position:absolute;inset:0;width:100%;height:100%}
.panel:after{content:'';position:absolute;inset:0;background:radial-gradient(ellipse 46% 36% at 50% 50%,rgba(81,38,199,.9),rgba(81,38,199,.55) 45%,rgba(81,38,199,0))}
.panel img{z-index:1;position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:${sq?340:400}px}
.copy{position:absolute;left:72px;right:56px;top:${72+panelH+(sq?54:80)}px}
h1{font-size:${sq?86:98}px;line-height:1.04;letter-spacing:-.035em;font-weight:650;color:#0e0e10}
h1 span{display:block;width:max-content;padding-right:8px;background:linear-gradient(90deg,#8a63f5,#6838ef 45%,#5126c7);-webkit-background-clip:text;color:transparent;padding-bottom:6px}
p{margin-top:${sq?18:30}px;font-size:${sq?32:36}px;color:#57565c;letter-spacing:-.01em}
.cta{display:inline-block;margin-top:52px;background:#6838ef;color:#fff;font-size:32px;font-weight:550;padding:28px 52px;border-radius:999px;display:${sq?'none':'inline-block'}}
</style>
<div class="panel"><canvas width="${w-144}" height="${panelH}"></canvas><img src="${logo}"></div>
<div class="copy"><h1>${ad.lines.join('<br>')}<span>${ad.accent}</span></h1><p>${ad.sub}</p><div class="cta">Book a call</div></div>
<script>
(() => {
  const c = document.querySelector('canvas'), x = c.getContext('2d'), W = c.width, H = c.height;
  const ramp = ${JSON.stringify(ramp)}.map(h => [1,3,5].map(i => parseInt(h.slice(i,i+2),16)));
  const img = x.createImageData(W,H), k = ${ad.seed};
  let r = k;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const u = i / W, v = j / H * H / W * 1.5;
    const a = u + .17*Math.sin(5.2*v + k) + .07*Math.sin(9*u + 4*v + 2*k);
    const b = v + .2*Math.sin(4.1*u + 1.7*k) + .06*Math.sin(8*v - 5*u + k);
    let t = a*.95 + .34*Math.sin(3.6*b + 2.4*a + k) - .02;
    t = Math.max(0, Math.min(1, t)) * (ramp.length - 1);
    const n = Math.min(Math.floor(t), ramp.length - 2), f = t - n, e = f*f*(3-2*f), m = (f + e) / 2;
    r = (r * 16807) % 2147483647;
    const g = (r / 2147483647 - .5) * 7;
    const o = (j*W + i) * 4;
    for (let q = 0; q < 3; q++) img.data[o+q] = ramp[n][q] + (ramp[n+1][q] - ramp[n][q]) * m + g;
    img.data[o+3] = 255;
  }
  x.putImageData(img,0,0);
})();
</script>`;
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM }), page = await browser.newPage();
  for (const [name, [w,h]] of Object.entries(sizes)) {
    fs.mkdirSync(path.join(here, name), { recursive: true });
    await page.setViewportSize({ width:w, height:h });
    for (const ad of ads) {
      await page.setContent(html(ad,w,h)); await page.evaluate(() => document.fonts.ready);
      const fit = await page.evaluate(() => [Math.max(...[...document.querySelector('.copy').children].map(e=>e.getBoundingClientRect().bottom)), document.querySelector('h1').scrollWidth]);
      console.log(name, ad.id, fit.join(' '));
      await page.screenshot({ path: path.join(here, name, `${ad.id}.png`) });
    }
  }
  // Optional review sheet: SHEET=/path/sheet.png node build.mjs
  if (process.env.SHEET) {
  await page.setViewportSize({ width:2000, height:520 });
  await page.setContent('<body style="margin:0;background:#222;display:flex;gap:10px;padding:10px">' + ads.map(a => `<img width="388" height="485" src="data:image/png;base64,${fs.readFileSync(path.join(here,'1080x1350',a.id+'.png')).toString('base64')}">`).join(''));
  await page.screenshot({ path: process.env.SHEET });
  }
  await browser.close();
})();
