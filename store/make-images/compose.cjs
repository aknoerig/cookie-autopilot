// Composes the store images (1280×800 screenshots, 440×280 and 1400×560 promo tiles) from capture.cjs output.
// Usage: CHROME=/path/to/chromium node store/make-images/compose.cjs
const path = require('path');
const { chromium } = require(require.resolve('playwright', { paths: [path.join(__dirname, '../../test/real')] }));
const fs = require('fs');
const repo = path.join(__dirname, '../..');
const outDir = `${repo}/store/images`;
fs.mkdirSync(outDir, { recursive: true });
const img = (p) => `data:image/png;base64,${fs.readFileSync(p).toString('base64')}`;
const icon = img(`${repo}/src/icons/icon128.png`);
const TXT = {
  en: [
    ['Cookie banners, answered your way', 'Choose “Essential only” or “Accept all” once. A ring shows which button will be clicked – Esc cancels.'],
    ['Always see what happened', 'A short note after every answer. The menu shows the result for each site.'],
    ['No guessing', 'Where rejecting is impossible, nothing is clicked. You decide.'],
    ['See every cookie', 'What the site stored, what is new since your answer, and the consent signal it passes on.'],
  ],
  de: [
    ['Cookie-Banner, beantwortet wie du willst', 'Einmal wählen: „Nur Essenzielle“ oder „Alle akzeptieren“. Ein Ring zeigt, welcher Knopf geklickt wird – Esc bricht ab.'],
    ['Du siehst immer, was passiert ist', 'Ein kurzer Hinweis nach jeder Antwort. Das Menü zeigt das Ergebnis pro Seite.'],
    ['Kein Raten', 'Wo Ablehnen nicht geht, klickt das Plugin nichts. Du entscheidest.'],
    ['Jedes Cookie im Blick', 'Was die Seite gespeichert hat, was seit deiner Antwort neu ist, und welches Einwilligungs-Signal sie weitergibt.'],
  ],
};
const TAG = { en: 'Cookie banners, answered your way.', de: 'Cookie-Banner, beantwortet wie du willst.' };
const css = `*{box-sizing:border-box;margin:0}body{font-family:Inter,system-ui,sans-serif;-webkit-font-smoothing:antialiased}`;
function slide(lang, i, shot, popup) {
  const [h, p] = TXT[lang][i];
  return `<!doctype html><html><head><meta charset="utf-8"><style>${css}
  body{width:1280px;height:800px;background:linear-gradient(160deg,#eef4ff 0%,#dbe7ff 55%,#c9dafc 100%);position:relative;overflow:hidden}
  .cap{position:absolute;top:34px;left:0;right:0;text-align:center}.cap h1{font-size:36px;font-weight:750;color:#0f172a;letter-spacing:-.5px}
  .cap p{font-size:18px;color:#334155;margin-top:10px}
  .win{position:absolute;left:160px;top:140px;width:960px;border-radius:12px;overflow:hidden;box-shadow:0 24px 60px #1e3a8a40,0 2px 6px #0002;background:#fff}
  .bar{height:30px;background:#e8ebf0;display:flex;align-items:center;gap:7px;padding-left:12px}.bar i{width:11px;height:11px;border-radius:50%;background:#cbd2dc;display:block}
  .win img{display:block;width:960px;height:600px}
  .pop{position:absolute;right:56px;top:272px;width:290px;border-radius:12px;overflow:hidden;box-shadow:0 24px 60px #1e3a8a55,0 2px 6px #0003}.pop img{display:block;width:100%}
  </style></head><body><div class="cap"><h1>${h}</h1><p>${p}</p></div>
  <div class="win"><div class="bar"><i></i><i></i><i></i></div><img src="${shot}"></div>
  ${popup ? `<div class="pop"><img src="${popup}"></div>` : ''}</body></html>`;
}
function tile(lang, w, hgt, big) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${css}
  body{width:${w}px;height:${hgt}px;background:linear-gradient(150deg,#1d4ed8,#2563eb 50%,#3b82f6);display:flex;align-items:center;justify-content:center;gap:${big ? 48 : 22}px;color:#fff;overflow:hidden}
  img{width:${big ? 200 : 104}px;height:${big ? 200 : 104}px;filter:drop-shadow(0 8px 18px #0004)}
  h1{font-size:${big ? 64 : 32}px;font-weight:800;letter-spacing:-.5px}p{font-size:${big ? 28 : 16}px;margin-top:${big ? 14 : 8}px;opacity:.92;max-width:${big ? 760 : 230}px;line-height:1.3}
  </style></head><body><img src="${icon}"><div><h1>Cookie Autopilot</h1><p>${TAG[lang]}</p></div></body></html>`;
}
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME, args: ['--headless=new'] });
  const render = async (html, w, h, file) => {
    const pg = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    await pg.setContent(html); await pg.waitForTimeout(300);
    await pg.screenshot({ path: file, type: 'png' }); await pg.close();
  };
  for (const lang of ['en', 'de']) {
    const s = (f) => img(path.join(__dirname, 'raw', lang, f));
    await render(slide(lang, 0, s('1-countdown.png')), 1280, 800, `${outDir}/screenshot-1-countdown-${lang}.png`);
    await render(slide(lang, 1, s('2-toast.png'), s('popup.png')), 1280, 800, `${outDir}/screenshot-2-result-${lang}.png`);
    await render(slide(lang, 2, s('3-paywall.png')), 1280, 800, `${outDir}/screenshot-3-no-guessing-${lang}.png`);
    await render(slide(lang, 3, s('4-report.png')), 1280, 800, `${outDir}/screenshot-4-report-${lang}.png`);
    await render(tile(lang, 440, 280, false), 440, 280, `${outDir}/promo-small-440x280-${lang}.png`);
    await render(tile(lang, 1400, 560, true), 1400, 560, `${outDir}/promo-marquee-1400x560-${lang}.png`);
  }
  await b.close();
})();
