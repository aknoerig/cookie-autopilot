// Captures raw screenshots of the extension on the demo pages (no real brands).
// Usage (from the repo root, after npm run build):
//   python3 -m http.server 8090 --bind 127.0.0.1 --directory store/make-images   (in a second terminal)
//   SHOT_LANG=en LANGUAGE=en CHROME=/path/to/chromium node store/make-images/capture.cjs
//   SHOT_LANG=de LANGUAGE=de CHROME=… node store/make-images/capture.cjs
// LANGUAGE sets Chrome's UI language on Linux; on macOS --lang does that.
const path = require('path');
const { chromium } = require(require.resolve('playwright', { paths: [path.join(__dirname, '../../test/real')] }));
const ext = path.join(__dirname, '../../dist');
const lang = process.env.SHOT_LANG || 'en';
const out = path.join(__dirname, 'raw', lang);
require('fs').mkdirSync(out, { recursive: true });
const B = 'http://www.example-news.test/demo'; const B2 = 'http://www.example-sports.test/demo';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const ctx = await chromium.launchPersistentContext(path.join(require('os').tmpdir(), 'ccb-store-' + Date.now()), {
    executablePath: process.env.CHROME, headless: false,
    args: ['--headless=new', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`, `--lang=${lang}`, '--no-proxy-server', '--hide-scrollbars', '--host-resolver-rules=MAP *.test 127.0.0.1:8090'],
    locale: lang === 'de' ? 'de-DE' : 'en-US', viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2,
  });
  let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const id = new URL(sw.url()).host;
  const set = (mode, countdownMs) => sw.evaluate(([mode, countdownMs]) => chrome.storage.sync.set({ settings: { enabled: true, mode, countdownMs, toasts: true, pausedSites: [] } }), [mode, countdownMs]);
  await set('reject', 4000);
  const page = await ctx.newPage();
  await page.goto(`${B}/news.html?lang=${lang}`);
  await page.waitForFunction(() => document.querySelector('cookie-autopilot-ui'), null, { timeout: 15000 }).catch(() => {});
  await sleep(1600);
  await page.screenshot({ path: `${out}/1-countdown.png` });
  await page.waitForFunction(() => window.__choice, null, { timeout: 15000 });
  await sleep(900);
  await page.mouse.move(1100, 120);
  await page.screenshot({ path: `${out}/2-toast.png` });
  const tabId = await sw.evaluate(async () => (await chrome.tabs.query({})).find((t) => /news\.html/.test(t.url || ''))?.id);
  // popup, with the news tab as "active tab" (screenshot only)
  const pop = await ctx.newPage();
  await pop.addInitScript((tabUrl) => {
    const q = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = (o) => (o && o.active ? q({ url: tabUrl }) : q(o));
  }, `${B}/news.html*`);
  await pop.setViewportSize({ width: 360, height: 700 });
  await pop.goto(`chrome-extension://${id}/popup.html`);
  await sleep(1500);
  const box = await pop.evaluate(() => { const r = document.body.getBoundingClientRect(); return { w: Math.ceil(r.width), h: Math.ceil(r.height) }; });
  await pop.setViewportSize({ width: box.w, height: box.h });
  await sleep(300);
  await pop.screenshot({ path: `${out}/popup.png` });
  // report
  const rep = await ctx.newPage();
  await rep.goto(`chrome-extension://${id}/report.html?tab=${tabId}`);
  await sleep(2500);
  await rep.screenshot({ path: `${out}/4-report.png` });
  // paywall
  const pw = await ctx.newPage();
  await pw.goto(`${B2}/paywall.html?lang=${lang}`);
  await sleep(9000);
  await pw.mouse.move(1100, 120);
  await pw.screenshot({ path: `${out}/3-paywall.png` });
  const st = await sw.evaluate(async () => chrome.storage.session.get(null));
  console.log(JSON.stringify(st).slice(0, 1500));
  await ctx.close();
})();
