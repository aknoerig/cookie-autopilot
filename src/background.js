import { L } from './i18n.js';
// Service Worker: liefert Regeln und Konfiguration an autoconsent, führt Eval-Snippets aus,
// leitet UI-Nachrichten an den Hauptframe weiter und pflegt Badge und Tab-Status.
import { evalSnippets, filterCompactRules } from '@duckduckgo/autoconsent';
import { getSettings, updateSettings, siteOf, isPaused, prettyCmp } from './shared.js';
import { snapshotBefore, buildReport } from './cookies.js';

// ---------- Regeln ----------
let compactRules = null;
let fullRulesWithOptIn = null;

async function loadCompact() {
  if (!compactRules) compactRules = await (await fetch(chrome.runtime.getURL('rules/compact-rules.json'))).json();
  return compactRules;
}

async function loadFull() {
  if (!fullRulesWithOptIn) {
    const { autoconsent } = await (await fetch(chrome.runtime.getURL('rules/rules.json'))).json();
    // Für "Alle akzeptieren" nur Regeln, die überhaupt einen Zustimmungs-Weg kennen
    fullRulesWithOptIn = autoconsent.filter((r) => Array.isArray(r.optIn) && r.optIn.length > 0);
  }
  return fullRulesWithOptIn;
}

function ruleRunsHere(rule, url, mainFrame) {
  const rc = rule.runContext || {};
  if (mainFrame && rc.main === false) return false;
  if (!mainFrame && rc.frame !== true) return false;
  if (rc.urlPattern && !url.match(rc.urlPattern)) return false;
  return true;
}

async function rulesFor(mode, url, mainFrame) {
  if (mode === 'accept') {
    const all = await loadFull();
    return { autoconsent: all.filter((r) => ruleRunsHere(r, url, mainFrame)) };
  }
  return { autoconsent: [], compact: filterCompactRules(await loadCompact(), { url, mainFrame }) };
}

function autoconsentConfig(enabled, debug = false) {
  return {
    enabled,
    autoAction: null,
    // Diese Regel blendet Sourcepoint-Banner im Hauptframe nur aus – auch „Pay or Okay“-Wände.
    // Wir beantworten Sourcepoint lieber im Banner-iframe (siehe content.js) oder sagen Bescheid.
    disabledCmps: ['sourcepoint-top'], // wir entscheiden selbst, wann geklickt wird (Countdown)
    enablePrehide: false, // Banner sichtbar lassen, damit man sieht, was passiert
    enableCosmeticRules: true,
    enableGeneratedRules: true,
    enableHeuristicDetection: true,
    enablePopupMutationObserver: true,
    heuristicMode: 'tier2', // erkennen ja – ob gehandelt wird, entscheidet content.js streng
    detectRetries: 20,
    // settings.debug (nur für Testläufe, siehe test/real): Ablauf von autoconsent in der Konsole der Seite
    logs: { lifecycle: debug, rulesteps: false, detectionsteps: false, evals: false, errors: debug, messages: false, waits: false },
  };
}

// ---------- Badge & Tab-Status ----------
const BADGE = {
  done: { text: '✓', color: '#16a34a' },
  hidden: { text: '✓', color: '#64748b' },
  failed: { text: '!', color: '#ea580c' },
  needsUser: { text: '?', color: '#ea580c' },
  cancelled: { text: '–', color: '#64748b' },
  counting: { text: '…', color: '#2563eb' },
  paused: { text: 'II', color: '#64748b' },
};

async function setTabStatus(tabId, status) {
  await chrome.storage.session.set({ [`tab-${tabId}`]: { ...status, at: Date.now() } });
  const b = BADGE[status.state];
  if (b) {
    await chrome.action.setBadgeBackgroundColor({ tabId, color: b.color }).catch(() => {});
    await chrome.action.setBadgeText({ tabId, text: b.text }).catch(() => {});
  } else {
    await chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
  }
}

async function refreshGlobalBadge() {
  const s = await getSettings();
  await chrome.action.setBadgeBackgroundColor({ color: '#64748b' });
  await chrome.action.setBadgeText({ text: s.enabled ? '' : L('AUS', 'OFF') });
  await chrome.action.setTitle({ title: s.enabled ? L('Cookie Autopilot (an)', 'Cookie Autopilot (on)') : L('Cookie Autopilot (aus)', 'Cookie Autopilot (off)') });
}

chrome.runtime.onInstalled.addListener(refreshGlobalBadge);
chrome.runtime.onStartup.addListener(refreshGlobalBadge);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && changes.settings) refreshGlobalBadge();
});
chrome.tabs.onRemoved.addListener((tabId) => chrome.storage.session.remove(`tab-${tabId}`));

// ---------- Bestätigung über Frames hinweg ----------
// Nach einem Countdown laufen Folgeschritte im selben Tab (z. B. Einstellungs-Dialog in neuem iframe)
// ohne zweiten Countdown. Mehrstufige Abläufe melden sich mit einer Frist an; kommt bis dahin kein
// Ergebnis, sagen wir dem Nutzer Bescheid.
const flowTimers = new Map();

async function getFlow(tabId) {
  return (await chrome.storage.session.get(`flow-${tabId}`))[`flow-${tabId}`] || null;
}
async function setFlow(tabId, flow) {
  if (flow) await chrome.storage.session.set({ [`flow-${tabId}`]: flow });
  else await chrome.storage.session.remove(`flow-${tabId}`);
}
function clearFlowTimer(tabId) {
  clearTimeout(flowTimers.get(tabId));
  flowTimers.delete(tabId);
}

const deferred = new Map();

async function applyStatus(tabId, tabUrl, status) {
  if (['done', 'failed', 'hidden', 'needsUser'].includes(status.state)) {
    clearFlowTimer(tabId);
    const f = await getFlow(tabId);
    if (f?.pending) await setFlow(tabId, { ...f, pending: null });
  }
  await setTabStatus(tabId, { ...status, cmpLabel: prettyCmp(status.cmp), site: siteOf(tabUrl) });
}

// ---------- Nachrichten ----------
function toTop(tabId, msg) {
  return chrome.tabs.sendMessage(tabId, msg, { frameId: 0 }).catch(() => {});
}
function toTab(tabId, msg) {
  return chrome.tabs.sendMessage(tabId, msg).catch(() => {});
}

async function handle(msg, sender) {
  const tabId = sender.tab?.id;
  const frameId = sender.frameId ?? 0;
  if (tabId === undefined) return;
  const frameUrl = sender.url || `${sender.origin}/`;
  const tabUrl = sender.tab?.url || frameUrl;

  switch (msg.type) {
    // --- autoconsent ---
    case 'init': {
      const s = await getSettings();
      const site = siteOf(tabUrl);
      const paused = isPaused(s, site);
      const enabled = s.enabled && !paused;
      if (frameId === 0) {
        clearFlowTimer(tabId);
        await chrome.storage.session.remove([`tab-${tabId}`, `flow-${tabId}`]);
        await chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
        if (s.enabled && paused) await setTabStatus(tabId, { state: 'paused', site });
      }
      const rules = enabled ? await rulesFor(s.mode, frameUrl, frameId === 0) : { autoconsent: [] };
      await chrome.tabs.sendMessage(tabId, { type: 'initResp', rules, config: autoconsentConfig(enabled, !!s.debug) }, { frameId }).catch(() => {});
      return;
    }
    case 'eval': {
      let result = false;
      const func = msg.snippetId && evalSnippets[msg.snippetId];
      if (func) {
        try {
          const [res] = await chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, world: 'MAIN', func });
          result = res?.result;
        } catch {
          result = false;
        }
      }
      await chrome.tabs.sendMessage(tabId, { type: 'evalResp', id: msg.id, result }, { frameId }).catch(() => {});
      return;
    }

    // --- eigene UI-Nachrichten ---
    case 'ccb:confirm': {
      const flow = (await getFlow(tabId)) || {};
      await setFlow(tabId, { ...flow, confirmedUntil: Date.now() + 30000 });
      return;
    }
    case 'ccb:flowStart': {
      // ein Zwischenschritt wurde geklickt; das Ergebnis muss in timeoutMs kommen
      const flow = (await getFlow(tabId)) || {};
      await setFlow(tabId, {
        ...flow,
        confirmedUntil: Date.now() + msg.timeoutMs + 5000,
        pending: msg.cmp,
        firstClicks: msg.clicks || [],
        attempts: (flow.attempts || 0) + 1,
      });
      clearFlowTimer(tabId);
      flowTimers.set(
        tabId,
        setTimeout(async () => {
          flowTimers.delete(tabId);
          const f = await getFlow(tabId);
          if (!f?.pending) return;
          await setFlow(tabId, { ...f, pending: null });
          await setTabStatus(tabId, { state: 'failed', cmp: msg.cmp, cmpLabel: prettyCmp(msg.cmp), mode: msg.mode, site: siteOf(tabUrl) });
          await toTop(tabId, {
            type: 'ccb:showToast',
            toast: {
              kind: 'warn',
              title: L('Nicht fertig beantwortet – bitte selbst wählen', 'Not fully answered – please choose yourself'),
              text: L(
                `Nach „${(msg.clicks || []).join(' → ')}“ kam nicht der erwartete Dialog.`,
                `After “${(msg.clicks || []).join(' → ')}” the expected dialog did not appear.`,
              ),
              actions: [{ id: 'pause', label: L('Hier pausieren', 'Pause here'), secondary: true }],
            },
          });
        }, msg.timeoutMs),
      );
      return;
    }
    case 'ccb:status': {
      await applyStatus(tabId, tabUrl, msg.status);
      return;
    }
    case 'ccb:deferredDone': {
      // Erfolg erst melden, wenn das Banner-iframe nach dem Klick nicht widerspricht
      // (Sourcepoint entfernt es beim Speichern; bleibt es stehen, meldet content.js 'ccb:cancelDeferred').
      const key = `${tabId}:${frameId}`;
      clearTimeout(deferred.get(key));
      deferred.set(
        key,
        setTimeout(async () => {
          deferred.delete(key);
          await applyStatus(tabId, tabUrl, msg.status);
          if (msg.toast) await toTop(tabId, { type: 'ccb:showToast', toast: msg.toast });
        }, msg.delayMs),
      );
      return;
    }
    case 'ccb:cancelDeferred': {
      const key = `${tabId}:${frameId}`;
      clearTimeout(deferred.get(key));
      deferred.delete(key);
      return;
    }
    case 'ccb:toast': {
      // Toasts erscheinen immer im Hauptframe, auch wenn das Banner in einem iframe sitzt
      await toTop(tabId, { type: 'ccb:showToast', toast: msg.toast });
      return;
    }
    case 'ccb:arm':
    case 'ccb:disarm': {
      if (frameId !== 0) await toTop(tabId, { type: msg.type });
      return;
    }
    case 'ccb:cancel': {
      await toTab(tabId, { type: 'ccb:cancel', reason: msg.reason });
      return;
    }
    case 'ccb:toastAction': {
      if (msg.id === 'pause') {
        const site = siteOf(tabUrl);
        if (!site) return;
        const s = await getSettings();
        if (!s.pausedSites.includes(site)) await updateSettings({ pausedSites: [...s.pausedSites, site] });
        await setTabStatus(tabId, { state: 'paused', site });
        await toTop(tabId, {
          type: 'ccb:showToast',
          toast: { kind: 'info', title: L(`Pausiert für ${site}`, `Paused for ${site}`), text: L('Ab dem nächsten Laden.', 'From the next page load.') },
        });
      } else if (msg.id === 'report') {
        await chrome.tabs.create({ url: chrome.runtime.getURL(`report.html?tab=${tabId}`), index: sender.tab.index + 1 });
      } else if (msg.id?.startsWith('runNow:')) {
        await toTab(tabId, { type: 'ccb:runNow', token: msg.id.slice(7) });
      }
      return;
    }
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'ccb:beforeAnswer') {
    // Schnappschuss der Cookies, bevor wir klicken (für „neu nach deiner Antwort“)
    const tab = sender.tab;
    snapshotBefore(tab.id, tab.url)
      .catch(() => {})
      .then(() => sendResponse(true));
    return true;
  }
  if (msg?.type === 'ccb:getReport') {
    buildReport(msg.tabId)
      .then(sendResponse)
      .catch((e) => sendResponse({ error: String(e?.message || e) }));
    return true;
  }
  if (msg?.type === 'ccb:isConfirmed') {
    const tabId = sender.tab?.id;
    getFlow(tabId).then((f) =>
      sendResponse({ confirmed: !!f && f.confirmedUntil > Date.now(), firstClicks: f?.firstClicks || [], attempts: f?.attempts || 0 }),
    );
    return true;
  }
  handle(msg, sender).catch((e) => console.warn('[Cookie Autopilot]', e));
  return false;
});

// ---------- Tastenkürzel ----------
chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'toggle-enabled') return;
  const s = await updateSettings({ enabled: !(await getSettings()).enabled });
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id !== undefined) {
    if (!s.enabled) await toTab(tab.id, { type: 'ccb:cancel', reason: 'disabled' });
    await toTop(tab.id, {
      type: 'ccb:showToast',
      toast: s.enabled
        ? { kind: 'ok', title: L('Cookie Autopilot ist an', 'Cookie Autopilot is on'), text: L('Ab dem nächsten Laden.', 'From the next page load.') }
        : { kind: 'info', title: L('Cookie Autopilot ist aus', 'Cookie Autopilot is off'), text: L('Alt+Shift+K schaltet wieder ein.', 'Alt+Shift+K turns it back on.') },
      force: true,
    });
  }
});
