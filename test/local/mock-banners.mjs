// Local test (no network): mock banners for cases that real sites showed.
// - shadow-two-layer (joyn.de): a banner deep in nested shadow roots (open and closed), with
//   <button><slot></slot></button> buttons, shown late; "Ablehnen oder Einstellungen" opens a
//   second layer (after a delay, with a text link "ablehnen" as well) whose "Einwilligungen ablehnen wie ausgewählt" has to be clicked as well.
// - shadow-very-late: the same banner only after 40 s, when autoconsent has stopped looking.
// - shadow-reload: the same, but the page reloads right after the answer (joyn.de does).
// - hidden-frame (bergfex.de): a Sourcepoint-like message iframe that is loaded hidden and shown
//   only later; nothing may be clicked (and no countdown run) before it is shown.
// Usage (needs Playwright from test/real): node test/local/mock-banners.mjs
// Env: CHROME (a Chrome/Chromium that allows --load-extension), HEADED=1, DBG=1 (print the page console)
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(join(here, '../real/package.json'))('playwright');
const ext = resolve(here, '../../dist');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SHADOW_PAGE = `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Shadow banner</title></head>
<body style="font:16px sans-serif;margin:40px"><h1>Testseite</h1><p>Inhalt.</p>
<script>
  window.clicks = [];
  customElements.define('x-button', class extends HTMLElement {
    constructor() {
      super();
      // closed on purpose: only chrome.dom.openOrClosedShadowRoot gets in
      const r = this.attachShadow({ mode: 'closed' });
      r.innerHTML = '<button style="padding:8px 16px"><slot></slot></button>';
      r.querySelector('button').addEventListener('click', () => this.dispatchEvent(new CustomEvent('press', { bubbles: true, composed: true })));
    }
  });
  customElements.define('x-dialog', class extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: 'open' });
      this.layer = 1;
      this.render();
      this.shadowRoot.addEventListener('press', (e) => {
        const label = e.target.textContent.trim();
        window.clicks.push(label);
        // the second layer takes a while (joyn.de loads its vendor list first)
        if (/Ablehnen oder Einstellungen/.test(label)) { this.layer = 0; this.render(); setTimeout(() => { this.layer = 2; this.render(); }, 2500); }
        else if (location.search.includes('reload=1')) { localStorage.answered = label; location.reload(); } // like joyn.de
        else document.querySelector('x-banner').remove();
      });
    }
    render() {
      this.shadowRoot.innerHTML = this.layer === 0 ? '<p>Lädt …</p>' : this.layer === 1
        ? '<h2>Dein Datenschutz</h2><p>Wir und unsere 120 Partner verwenden Cookies und andere Technologien, um auf Informationen auf deinem Gerät zuzugreifen und personalisierte Werbung anzuzeigen.</p>' +
          '<x-button>Alles akzeptieren</x-button> <x-button>Ablehnen oder Einstellungen</x-button>'
        : '<h2>Einstellungen</h2><p>Zwecke: Werbung, Messung. Wir und unsere 120 Partner verwenden Cookies. Du kannst das <a href="#" onclick="return false">ablehnen</a>.</p>' +
          '<x-button>Alles akzeptieren</x-button> <x-button>Einwilligungen ablehnen wie ausgewählt</x-button>';
    }
  });
  customElements.define('x-banner', class extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: 'open' }).innerHTML =
        '<dialog open style="padding:0;border:0"><div style="position:fixed;right:0;top:0;bottom:0;width:420px;padding:20px;background:#fff;border-left:2px solid #333"><x-dialog></x-dialog></div></dialog>';
    }
  });
  if (localStorage.answered) window.clicks.push('(after reload) ' + localStorage.answered);
  else setTimeout(() => document.body.prepend(document.createElement('x-banner')), location.search.includes('late=1') ? 40000 : 6000); // late, like joyn.de (sometimes very late)
</script></body></html>`;

// Top page: the message container stays display:none until SHOW_AFTER ms
const SHOW_AFTER = 16000; // bergfex.de shows it on the first scroll, i.e. any time later
const hiddenTop = (framePort) => `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Hidden frame</title></head>
<body style="font:16px sans-serif;margin:40px"><h1>Testseite</h1><p>Inhalt.</p>
<div id="sp_message_container_1" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,.4)">
  <iframe id="sp_message_iframe_1" style="width:600px;height:400px;margin:100px auto;display:block;border:0;background:#fff"
    src="http://127.0.0.1:${framePort}/index.html?message_id=1&consentUUID=null"></iframe>
</div>
<script>
  window.shownAt = 0;
  window.clicks = [];
  addEventListener('message', (e) => { if (e.data && e.data.click) { window.clicks.push({ label: e.data.click, shown: !!window.shownAt }); document.getElementById('sp_message_container_1').remove(); } });
  setTimeout(() => { document.getElementById('sp_message_container_1').style.display = 'block'; window.shownAt = Date.now(); }, ${SHOW_AFTER});
</script></body></html>`;

const MESSAGE = `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Message</title></head>
<body style="font:15px sans-serif;padding:20px">
<p>Wir und unsere 1031 Partner nutzen Cookies und verwenden personenbezogene Daten für personalisierte Werbung.</p>
<button class="message-button sp_choice_type_11">Akzeptieren &amp; Schließen</button>
<button class="message-button sp_choice_type_12">Einstellungen</button>
<button class="message-button sp_choice_type_13">Nur notwendige akzeptieren</button>
<script>
  document.addEventListener('click', (e) => { if (e.target.tagName === 'BUTTON') parent.postMessage({ click: e.target.textContent }, '*'); });
</script></body></html>`;

function serve(handler) {
  return new Promise((r) => {
    const s = createServer(handler).listen(0, '127.0.0.1', () => r(s));
  });
}
const html = (res, body) => (res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }), res.end(body));
const frameServer = await serve((req, res) => html(res, MESSAGE));
const framePort = frameServer.address().port;
const pageServer = await serve((req, res) => html(res, req.url.startsWith('/hidden') ? hiddenTop(framePort) : SHADOW_PAGE));
const base = `http://localhost:${pageServer.address().port}`;

async function run(name, path, mode, check, countdownMs = 1500, waitMs = 40000) {
  const profile = join(tmpdir(), `ccb-mock-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(profile, { recursive: true });
  const ctx = await chromium.launchPersistentContext(profile, {
    headless: !process.env.HEADED,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--lang=de-DE'],
    ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}),
    viewport: { width: 1200, height: 800 },
  });
  const r = { name, mode, countdownMs };
  try {
    let [sw] = ctx.serviceWorkers();
    if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 10000 });
    await sw.evaluate(([mode, countdownMs]) => chrome.storage.sync.set({ settings: { enabled: true, mode, countdownMs, toasts: true, pausedSites: [], debug: true } }), [mode, countdownMs]);
    const page = await ctx.newPage();
    if (process.env.DBG) { const t0 = Date.now(); page.on('console', (m) => console.log(((Date.now() - t0) / 1000).toFixed(1), m.text().slice(0, 140))); }
    const status = () =>
      sw.evaluate(async () => {
        const [t] = (await chrome.tabs.query({})).filter((x) => /^http/.test(x.url || ''));
        return t ? (await chrome.storage.session.get(`tab-${t.id}`))[`tab-${t.id}`] || null : null;
      });
    await page.goto(base + path);
    r.early = (await status())?.state || null; // shortly after load
    let st = null;
    for (const end = Date.now() + waitMs; Date.now() < end; await sleep(300)) {
      st = await status();
      if (['done', 'failed', 'needsUser', 'hidden', 'cancelled'].includes(st?.state)) break;
    }
    await sleep(500);
    r.status = st ? `${st.state} · ${st.detail || ''}` : null;
    r.clicks = await page.evaluate(() => window.clicks);
    r.ok = check(r, st);
  } catch (e) {
    r.error = e.message.split('\n')[0];
    r.ok = false;
  } finally {
    await ctx.close().catch(() => {});
    rmSync(profile, { recursive: true, force: true });
  }
  console.log(`${r.ok ? 'PASS' : 'FAIL'} ${name} [${mode}] ${JSON.stringify(r)}`);
  return r;
}

// without a countdown nothing (no ring animation) holds the answer back until the frame is shown
const hiddenOk = (r, st) =>
  r.early === null && st?.state === 'done' && r.clicks.length === 1 && r.clicks[0].shown && /Nur notwendige/.test(r.clicks[0].label);
const results = [
  await run('shadow-two-layer', '/shadow', 'reject', (r, st) =>
    st?.state === 'done' && r.clicks.join(' | ') === 'Ablehnen oder Einstellungen | Einwilligungen ablehnen wie ausgewählt'),
  // the page reloads right after the answer: the report must survive that
  await run('shadow-reload', '/shadow?reload=1', 'reject', (r, st) =>
    st?.state === 'done' && /Einwilligungen ablehnen wie ausgewählt/.test(st.detail || '') && r.clicks.join() === '(after reload) Einwilligungen ablehnen wie ausgewählt'),
  // the banner comes after autoconsent has stopped looking
  await run('shadow-very-late', '/shadow?late=1', 'accept', (r, st) => st?.state === 'done' && r.clicks.join(' | ') === 'Alles akzeptieren', 1500, 60000),
  await run('shadow-two-layer', '/shadow', 'accept', (r, st) => st?.state === 'done' && r.clicks.join(' | ') === 'Alles akzeptieren'),
  ...(await Promise.all([1500, 0].map((cd) => run('hidden-frame', '/hidden', 'reject', hiddenOk, cd)))),
];
frameServer.close();
pageServer.close();
process.exit(results.every((r) => r.ok) ? 0 : 1);
