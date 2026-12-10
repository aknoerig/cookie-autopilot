// Local test (no network): a cookie banner page opened in a background tab.
// Expectation: nothing is clicked while the tab is hidden; once the tab is shown, the countdown
// runs, the banner is answered while visible, and the result toast is still on screen afterwards.
//
// Playwright makes every page it attaches to report "visible", so this test starts Chrome itself
// and talks to the extension's service worker over the DevTools protocol only.
// Usage: node background-tab.mjs   Env: CHROME (a Chrome/Chromium that allows --load-extension,
// e.g. Chrome for Testing or Playwright's Chromium), COUNTDOWN (ms, default 1500), HEADED=1
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const ext = resolve(here, '../../dist');
const out = join(here, 'out');
mkdirSync(out, { recursive: true });
const COUNTDOWN = Number(process.env.COUNTDOWN ?? 1500);
const CHROME = process.env.CHROME || 'google-chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The page logs every click on its banner, with the tab's visibility at that moment.
// ?raf=1: the banner is only built in an animation frame (hidden tabs get none).
const PAGE = `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Banner test</title></head>
<body style="font:16px sans-serif;margin:40px"><h1>Testseite</h1><p>Inhalt.</p>
<script>
  window.clicks = [];
  function build() {
    const b = document.createElement('div');
    b.id = 'cookie-banner';
    b.setAttribute('role', 'dialog');
    b.style.cssText = 'position:fixed;left:0;right:0;bottom:0;padding:20px;background:#fff;border-top:2px solid #333;z-index:1000';
    b.innerHTML = '<p>Wir verwenden Cookies, um Inhalte zu personalisieren und unseren Datenverkehr zu analysieren.</p>' +
      '<button id="acc">Alle akzeptieren</button> <button id="rej">Alle ablehnen</button>';
    b.addEventListener('click', (e) => {
      if (e.target.tagName !== 'BUTTON') return;
      window.clicks.push({ id: e.target.id, visibility: document.visibilityState, t: Date.now() });
      b.remove();
    });
    document.body.appendChild(b);
  }
  if (location.search.includes('raf=1')) requestAnimationFrame(build); else build();
</script></body></html>`;

const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(PAGE);
}).listen(0);
const base = `http://localhost:${server.address().port}/`;

// Minimal DevTools protocol client
async function cdpConnect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
  let id = 0;
  const waiting = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && waiting.has(m.id)) {
      const { res, rej } = waiting.get(m.id);
      waiting.delete(m.id);
      m.error ? rej(new Error(m.error.message)) : res(m.result);
    }
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((res, rej) => {
      const k = ++id;
      waiting.set(k, { res, rej });
      ws.send(JSON.stringify({ id: k, method, params, sessionId }));
    });
  return { send, close: () => ws.close() };
}

async function run(name, query, { leave = false } = {}) {
  const profile = join(tmpdir(), `ccb-local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(profile, { recursive: true });
  const chrome = spawn(
    CHROME,
    [
      `--user-data-dir=${profile}`,
      '--remote-debugging-port=0',
      `--disable-extensions-except=${ext}`,
      `--load-extension=${ext}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--lang=de-DE',
      '--window-size=1200,850',
      ...(process.env.HEADED ? [] : ['--headless=new']),
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  const r = { name };
  let cdp;
  try {
    const portFile = join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
    const [port, path] = readFileSync(portFile, 'utf8').trim().split('\n');
    cdp = await cdpConnect(`ws://127.0.0.1:${port}${path}`);
    // find our extension's service worker (Chrome may run component extensions too)
    let sessionId;
    const evalIn = async (sid, expression) => {
      const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sid);
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
      return result.value;
    };
    for (let i = 0; i < 100 && !sessionId; i++) {
      const { targetInfos } = await cdp.send('Target.getTargets');
      for (const t of targetInfos.filter((t) => t.type === 'service_worker' && t.url.startsWith('chrome-extension://'))) {
        const { sessionId: sid } = await cdp.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
        const name = await evalIn(sid, 'chrome.runtime.getManifest().name').catch(() => null);
        if (name === 'Cookie Autopilot') sessionId = sid;
        else await cdp.send('Target.detachFromTarget', { sessionId: sid });
      }
      if (!sessionId) await sleep(100);
    }
    // run code in the extension's service worker
    const sw = (fn, arg) => evalIn(sessionId, `(${fn})(${JSON.stringify(arg)})`);
    // run code in the page's own world, via the extension
    const inPage = (tabId, fn) =>
      sw(
        async ([tabId, src]) => {
          const [res] = await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: new Function(`return (${src})()`) });
          return res?.result;
        },
        [tabId, fn.toString()],
      );
    // screenshot of the tab via its own DevTools target (attached only once the tab is in front)
    const shot = async (tabId, file) => {
      const url = await sw(async (id) => (await chrome.tabs.get(id)).url, tabId);
      const { targetInfos } = await cdp.send('Target.getTargets');
      const t = targetInfos.find((x) => x.type === 'page' && x.url === url);
      const { sessionId: sid } = await cdp.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, sid);
      await cdp.send('Target.detachFromTarget', { sessionId: sid });
      writeFileSync(join(out, file), Buffer.from(data, 'base64'));
    };
    await sw((countdownMs) => chrome.storage.sync.set({ settings: { enabled: true, mode: 'reject', countdownMs, toasts: true, pausedSites: [] } }), COUNTDOWN);
    const tabId = await sw(async (url) => {
      const t = await chrome.tabs.create({ url, active: false });
      await new Promise((res) => {
        const on = (id, info) => id === t.id && info.status === 'complete' && (chrome.tabs.onUpdated.removeListener(on), res());
        chrome.tabs.onUpdated.addListener(on);
      });
      return t.id;
    }, base + query);
    const status = () => sw(async (id) => (await chrome.storage.session.get(`tab-${id}`))[`tab-${id}`]?.state || null, tabId);

    await sleep(8000); // plenty of time to act, if it wanted to
    r.hiddenVisibility = await inPage(tabId, () => document.visibilityState);
    r.clicksWhileHidden = (await inPage(tabId, () => window.clicks)).length;
    r.statusWhileHidden = await status();

    let shownAt = Date.now();
    const show = (id) => sw((id) => chrome.tabs.update(id, { active: true }), id);
    const frontId = await sw(async (id) => (await chrome.tabs.query({})).find((t) => t.id !== id)?.id, tabId);
    await show(tabId);
    await sleep(Math.min(700, COUNTDOWN / 2));
    // (a DevTools screenshot keeps the tab "visible" afterwards, so not in the look-away run)
    if (!leave) await shot(tabId, `${name}-countdown.png`);
    if (leave) {
      // the user looks away during the countdown: it has to pause, not run out unseen
      await show(frontId);
      await sleep(5000);
      r.awayVisibility = await inPage(tabId, () => document.visibilityState);
      r.clicksWhileAway = (await inPage(tabId, () => window.clicks)).length;
      await show(tabId);
      shownAt = Date.now() - Math.min(700, COUNTDOWN / 2); // time already seen before leaving
    }
    let st = null;
    for (const end = Date.now() + COUNTDOWN + 8000; Date.now() < end; await sleep(200)) {
      st = await status();
      if (['done', 'failed', 'needsUser', 'hidden'].includes(st)) break;
    }
    r.statusAfterShow = st;
    const clicks = await inPage(tabId, () => window.clicks);
    r.clicks = clicks.map((c) => `${c.id}@${c.visibility}+${c.t - shownAt}ms`);
    if (leave) {
      // ... and away again right after the answer: the result note must still be there on return
      await show(frontId);
      await sleep(8000);
      await show(tabId);
      await sleep(300);
    } else {
      await sleep(1500);
    }
    await shot(tabId, `${name}-result.png`); // look at it: the result note (top right) must be visible
    r.ok =
      r.hiddenVisibility === 'hidden' &&
      r.clicksWhileHidden === 0 &&
      r.statusWhileHidden === null &&
      r.statusAfterShow === 'done' &&
      (!leave || r.clicksWhileAway === 0) &&
      clicks.length === 1 &&
      clicks[0].id === 'rej' &&
      clicks[0].visibility === 'visible' &&
      clicks[0].t - shownAt >= COUNTDOWN;
  } catch (e) {
    r.error = e.message.split('\n')[0];
    r.ok = false;
  } finally {
    cdp?.close();
    chrome.kill();
    await sleep(500);
    rmSync(profile, { recursive: true, force: true });
  }
  console.log(`${r.ok ? 'PASS' : 'FAIL'} ${name} ${JSON.stringify(r)}`);
  return r;
}

const results = [await run('plain', ''), await run('raf-banner', '?raf=1'), await run('look-away', '', { leave: true })];
server.close();
console.log(`Screenshots: ${out}`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
