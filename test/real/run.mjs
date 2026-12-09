// Test run on real sites: loads dist/ into Chromium (Playwright), with a fresh profile per site and mode.
// Usage: node run.mjs [modes=reject,accept] [domain ... | @list ...]   (lists: lists.mjs, default @de)
// Env: PARALLEL (default 4), COUNTDOWN in ms (default 0), REPEAT, CHROME, URL_TEMPLATE, EXTRA_ARGS ('|'-separated)
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LISTS } from './lists.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const ext = resolve(here, '../../dist');
const out = join(here, 'out');
mkdirSync(out, { recursive: true });

const args = process.argv.slice(2);
// Lists live in lists.mjs; @name takes a whole list, e.g. node run.mjs accept,reject @eu @us
const modes = (args[0] && /^(accept|reject)(,(accept|reject))*$/.test(args[0]) ? args.shift() : 'reject,accept').split(',');
const domains = (args.length ? args : ['@de']).flatMap((a) => {
  if (!a.startsWith('@')) return [a];
  const list = LISTS[a.slice(1)];
  if (!list) throw new Error(`Unknown list ${a} (available: ${Object.keys(LISTS).map((k) => '@' + k).join(', ')})`);
  return list;
});
const TERMINAL = new Set(['done', 'hidden', 'failed', 'needsUser', 'cancelled']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function tabStatus(sw) {
  return sw.evaluate(async () => {
    const tabs = await chrome.tabs.query({});
    const t = tabs.find((x) => /^https?:/.test(x.url || ''));
    if (!t) return null;
    return (await chrome.storage.session.get(`tab-${t.id}`))[`tab-${t.id}`] || null;
  });
}

async function waitStatus(sw, ms) {
  const end = Date.now() + ms;
  let st = null;
  while (Date.now() < end) {
    st = await tabStatus(sw).catch(() => null);
    if (st && TERMINAL.has(st.state)) return st;
    await sleep(500);
  }
  return st;
}

async function tcf(page) {
  return page
    .evaluate(
      () =>
        new Promise((res) => {
          if (typeof window.__tcfapi !== 'function') return res(null);
          const t = setTimeout(() => res(null), 2000);
          window.__tcfapi('getTCData', 2, (d, ok) => {
            clearTimeout(t);
            if (!ok || !d) return res(null);
            const p = Object.entries(d.purpose?.consents || {}).filter(([, v]) => v).map(([k]) => +k);
            res({ eventStatus: d.eventStatus, purposeConsents: p, vendorConsents: Object.values(d.vendor?.consents || {}).filter(Boolean).length });
          });
        }),
    )
    .catch(() => null);
}

async function runOne(domain, mode, tag = '') {
  const profile = join(tmpdir(), `ccb-real-${domain}-${mode}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const ctx = await chromium.launchPersistentContext(profile, {
    headless: true,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--lang=de-DE', '--accept-lang=de-DE,de', ...(process.env.EXTRA_ARGS ? process.env.EXTRA_ARGS.split('|') : [])],
    ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}),
    locale: 'de-DE',
    viewport: { width: 1366, height: 900 },
  });
  const r = { domain, mode };
  try {
    let [sw] = ctx.serviceWorkers();
    if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 10000 });
    const countdownMs = Number(process.env.COUNTDOWN ?? 0); // default 0 = no countdown, faster
    await sw.evaluate(
      async ([mode, countdownMs]) => chrome.storage.sync.set({ settings: { enabled: true, mode, countdownMs, toasts: true, pausedSites: [], debug: true } }),
      [mode, countdownMs],
    );
    const page = await ctx.newPage();
    const t0 = Date.now();
    r.log = [];
    page.on('console', (m) => {
      const t = m.text();
      if (/Found CMP|popup is|no CMP|no popup|Detecting CMPs|Heuristic|opt (in|out)|error|Cookie Autopilot|timed out/i.test(t) && r.log.length < 60) {
        r.log.push(`${((Date.now() - t0) / 1000).toFixed(1)}s ${t.slice(0, 160)}`);
      }
    });
    await page.goto((process.env.URL_TEMPLATE || 'https://www.{d}/').replace('{d}', domain), { waitUntil: 'domcontentloaded', timeout: 30000 }).catch((e) => (r.loadError = e.message.split('\n')[0]));
    r.finalUrl = page.url();
    r.title = await page.title().catch(() => '');
    const st = await waitStatus(sw, 25000);
    await sleep(3500); // wait for a deferred success report (Sourcepoint)
    r.status = (await tabStatus(sw).catch(() => null)) || st;
    r.tcf = await tcf(page);
    await page.screenshot({ path: join(out, `${domain}-${mode}${tag}.png`) }).catch(() => {});
    // Does the banner come back after a reload? (= the answer was not saved)
    if (r.status?.state === 'done') {
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
      await sleep(6000);
      r.afterReload = await tabStatus(sw).catch(() => null);
      await page.screenshot({ path: join(out, `${domain}-${mode}${tag}-reload.png`) }).catch(() => {});
    }
  } catch (e) {
    r.error = e.message.split('\n')[0];
  } finally {
    await ctx.close().catch(() => {});
    rmSync(profile, { recursive: true, force: true });
  }
  return r;
}

const repeat = Number(process.env.REPEAT || 1);
// Several browsers at once (PARALLEL, default 4); every site still gets its own profile
const PARALLEL = Math.max(1, Number(process.env.PARALLEL || 4));
const jobs = [];
for (const d of domains) for (let i = 0; i < repeat; i++) for (const m of modes) jobs.push({ d, m, i });
const results = new Array(jobs.length);
let next = 0;
async function worker() {
  while (next < jobs.length) {
    const k = next++;
    const { d, m, i } = jobs[k];
    const r = await runOne(d, m, repeat > 1 ? `-${i + 1}` : '');
    r.run = i + 1;
    results[k] = r;
    const s = r.status;
    console.log(`${d} [${m}] ${s ? `${s.state} · ${s.cmp || ''} · ${s.detail || ''}` : r.error || r.loadError || 'no banner detected'}${r.afterReload ? ` · after reload: ${r.afterReload.state}` : ''}`);
    writeFileSync(join(out, 'results.json'), JSON.stringify(results.filter(Boolean), null, 2));
  }
}
const started = Date.now();
await Promise.all(Array.from({ length: Math.min(PARALLEL, jobs.length) }, worker));
console.log(`Done in ${Math.round((Date.now() - started) / 1000)} s: ${join(out, 'results.json')}`);
