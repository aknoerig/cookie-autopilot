import { L } from './i18n.js';
// Cookie-Bericht: welche Cookies liegen für diese Seite und ihre Drittanbieter im Browser,
// was ist seit deiner Antwort neu, und was sagt das Einwilligungs-Signal (TCF) der Seite?
import { getDomain } from 'tldts';
import { classifyCookie } from './cookie-db.js';

// ----- Welche Domains hat der Tab geladen? (nicht blockierender webRequest) -----
const hostsByTab = new Map();
const flushTimers = new Map();

function remember(tabId, host) {
  let set = hostsByTab.get(tabId);
  if (!set) hostsByTab.set(tabId, (set = new Set()));
  if (set.has(host)) return;
  set.add(host);
  clearTimeout(flushTimers.get(tabId));
  flushTimers.set(tabId, setTimeout(() => chrome.storage.session.set({ [`hosts-${tabId}`]: [...set] }), 1000));
}

chrome.webRequest.onBeforeRequest.addListener(
  (d) => {
    if (d.tabId < 0) return;
    let host;
    try {
      host = new URL(d.url).hostname;
    } catch {
      return;
    }
    if (d.type === 'main_frame') {
      hostsByTab.set(d.tabId, new Set());
      chrome.storage.session.remove([`hosts-${d.tabId}`, `before-${d.tabId}`]);
    }
    remember(d.tabId, host);
  },
  { urls: ['http://*/*', 'https://*/*'] },
);
chrome.tabs.onRemoved.addListener((tabId) => {
  hostsByTab.delete(tabId);
  chrome.storage.session.remove([`hosts-${tabId}`, `before-${tabId}`]);
});

async function hostsFor(tabId) {
  const stored = (await chrome.storage.session.get(`hosts-${tabId}`))[`hosts-${tabId}`] || [];
  return new Set([...stored, ...(hostsByTab.get(tabId) || [])]);
}

const cookieKey = (c) => `${c.name}|${c.domain}|${c.path}|${c.partitionKey?.topLevelSite || ''}`;

async function collectCookies(tabId, topUrl) {
  const topSite = getDomain(new URL(topUrl).hostname) || new URL(topUrl).hostname;
  const domains = new Set([topSite]);
  for (const h of await hostsFor(tabId)) domains.add(getDomain(h) || h);
  const topLevelSite = `${new URL(topUrl).protocol}//${topSite}`;
  const all = new Map();
  for (const d of domains) {
    const lists = await Promise.all([
      chrome.cookies.getAll({ domain: d }).catch(() => []),
      chrome.cookies.getAll({ domain: d, partitionKey: { topLevelSite } }).catch(() => []),
    ]);
    for (const c of lists.flat()) all.set(cookieKey(c), c);
  }
  return { topSite, cookies: [...all.values()] };
}

// Vor dem ersten Klick einen Schnappschuss merken, um „neu nach deiner Antwort“ zeigen zu können
export async function snapshotBefore(tabId, topUrl) {
  const key = `before-${tabId}`;
  if ((await chrome.storage.session.get(key))[key]) return;
  const { cookies } = await collectCookies(tabId, topUrl);
  await chrome.storage.session.set({
    [key]: { at: Date.now(), url: topUrl, values: Object.fromEntries(cookies.map((c) => [cookieKey(c), c.value])) },
  });
}

// TCF-Signal im Hauptframe lesen (falls die Seite TCF nutzt)
async function readTcf(tabId) {
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      world: 'MAIN',
      func: () =>
        new Promise((resolve) => {
          if (typeof window.__tcfapi !== 'function') return resolve(null);
          const t = setTimeout(() => resolve(null), 1500);
          try {
            window.__tcfapi('getTCData', 2, (d, ok) => {
              clearTimeout(t);
              if (!ok || !d) return resolve(null);
              const on = (o) => Object.entries(o || {}).filter(([, v]) => v).map(([k]) => Number(k));
              resolve({
                cmpId: d.cmpId,
                gdprApplies: d.gdprApplies,
                eventStatus: d.eventStatus,
                purposeConsents: on(d.purpose?.consents),
                purposeLI: on(d.purpose?.legitimateInterests),
                vendorConsents: on(d.vendor?.consents).length,
                vendorLI: on(d.vendor?.legitimateInterests).length,
                specialFeatures: on(d.specialFeatureOptins),
              });
            });
          } catch {
            clearTimeout(t);
            resolve(null);
          }
        }),
    });
    return res?.result || null;
  } catch {
    return null;
  }
}

export async function buildReport(tabId) {
  const tab = await chrome.tabs.get(tabId);
  if (!tab?.url || !/^https?:/.test(tab.url)) return { error: L('Diese Seite hat keine Cookies, die man auswerten kann.', 'This page has no cookies that can be analysed.') };
  const [{ topSite, cookies }, tcf, store] = await Promise.all([
    collectCookies(tabId, tab.url),
    readTcf(tabId),
    chrome.storage.session.get([`before-${tabId}`, `tab-${tabId}`]),
  ]);
  const before = store[`before-${tabId}`];
  const now = Date.now() / 1000;
  const rows = cookies
    .map((c) => {
      const key = cookieKey(c);
      const known = classifyCookie(c.name, c.domain);
      const site = getDomain(c.domain.replace(/^\./, '')) || c.domain.replace(/^\./, '');
      let change = null;
      if (before) {
        if (!(key in before.values)) change = 'neu';
        else if (before.values[key] !== c.value) change = 'geändert';
      }
      return {
        name: c.name,
        domain: c.domain,
        site,
        firstParty: site === topSite,
        path: c.path,
        expires: c.session ? null : c.expirationDate,
        expiresIn: c.session ? null : Math.round(c.expirationDate - now),
        size: c.name.length + c.value.length,
        secure: c.secure,
        httpOnly: c.httpOnly,
        sameSite: c.sameSite,
        partitioned: !!c.partitionKey,
        category: known?.category || null,
        knownAs: known?.label || null,
        change,
      };
    })
    .sort((a, b) => Number(b.firstParty) - Number(a.firstParty) || a.site.localeCompare(b.site) || a.name.localeCompare(b.name));

  const count = (f) => rows.filter(f).length;
  return {
    url: tab.url,
    topSite,
    status: store[`tab-${tabId}`] || null,
    beforeAt: before?.at || null,
    tcf,
    rows,
    summary: {
      total: rows.length,
      firstParty: count((r) => r.firstParty),
      thirdParty: count((r) => !r.firstParty),
      changed: count((r) => r.change),
      advertising: count((r) => r.category === 'Werbung'),
      analytics: count((r) => r.category === 'Analyse'),
    },
  };
}
