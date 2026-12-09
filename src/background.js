import { i18n } from './i18n.js';
// Service worker: serves rules and config to autoconsent, runs eval snippets,
// relays UI messages to the top frame and keeps the badge and per-tab status up to date.
import { evalSnippets, filterCompactRules } from '@duckduckgo/autoconsent';
import { getSettings, updateSettings, siteOf, isPaused, prettyCmp } from './shared.js';
import { snapshotBefore, buildReport } from './cookies.js';

// ---------- Rules ----------
let compactRules = null;
let fullRulesWithOptIn = null;

async function loadCompact() {
  if (!compactRules) compactRules = await (await fetch(chrome.runtime.getURL('rules/compact-rules.json'))).json();
  return compactRules;
}

async function loadFull() {
  if (!fullRulesWithOptIn) {
    const { autoconsent } = await (await fetch(chrome.runtime.getURL('rules/rules.json'))).json();
    // For "Accept all", only rules that know a way to accept at all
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
    // This rule only hides Sourcepoint banners in the top frame, including pay-or-okay walls.
    // We answer Sourcepoint inside the banner iframe instead (see content.js) or tell the user.
    disabledCmps: ['sourcepoint-top'], // we decide ourselves when to click (countdown)
    enablePrehide: false, // keep banners visible so the user sees what happens
    enableCosmeticRules: true,
    enableGeneratedRules: true,
    enableHeuristicDetection: true,
    enablePopupMutationObserver: true,
    heuristicMode: 'tier2', // detect, yes; content.js decides strictly whether to act
    detectRetries: 20,
    // settings.debug (test runs only, see test/real): log autoconsent's steps to the page console
    logs: { lifecycle: debug, rulesteps: false, detectionsteps: false, evals: false, errors: debug, messages: false, waits: false },
  };
}

// ---------- Badge & tab status ----------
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
  await chrome.action.setBadgeText({ text: s.enabled ? '' : i18n('badgeOff') });
  await chrome.action.setTitle({ title: s.enabled ? i18n('cookieAutopilotOn') : i18n('cookieAutopilotOff') });
}

chrome.runtime.onInstalled.addListener(refreshGlobalBadge);
chrome.runtime.onStartup.addListener(refreshGlobalBadge);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && changes.settings) refreshGlobalBadge();
});
chrome.tabs.onRemoved.addListener((tabId) => chrome.storage.session.remove([`tab-${tabId}`, `flow-${tabId}`]));

// ---------- Confirmation across frames ----------
// After one countdown, follow-up steps in the same tab (e.g. a settings dialog in a new iframe) run
// without a second countdown. Multi-step flows register with a deadline; if no result arrives by
// then, we tell the user.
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

// ---------- Messages ----------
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

    // --- our own UI messages ---
    case 'ccb:confirm': {
      const flow = (await getFlow(tabId)) || {};
      await setFlow(tabId, { ...flow, confirmedUntil: Date.now() + 30000 });
      return;
    }
    case 'ccb:flowStart': {
      // an intermediate step was clicked; the result must arrive within timeoutMs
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
              title: i18n('notFullyAnsweredPleaseChoose'),
              text: i18n('afterTheExpectedDialogDid', [(msg.clicks || []).join(' → ')]),
              actions: [{ id: 'pause', label: i18n('pauseHere'), secondary: true }],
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
      // Only report success if the banner iframe does not object after the click
      // (Sourcepoint removes it on save; if it stays, content.js sends 'ccb:cancelDeferred').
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
      // Toasts always appear in the top frame, even if the banner lives in an iframe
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
          toast: { kind: 'info', title: i18n('pausedFor', [site]), text: i18n('fromTheNextPageLoad') },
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
    // Snapshot the cookies before we click (for "new since your answer")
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

// ---------- Keyboard shortcut ----------
chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'toggle-enabled') return;
  const s = await updateSettings({ enabled: !(await getSettings()).enabled });
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id !== undefined) {
    if (!s.enabled) await toTab(tab.id, { type: 'ccb:cancel', reason: 'disabled' });
    await toTop(tab.id, {
      type: 'ccb:showToast',
      toast: s.enabled
        ? { kind: 'ok', title: i18n('cookieAutopilotIsOn'), text: i18n('fromTheNextPageLoad') }
        : { kind: 'info', title: i18n('cookieAutopilotIsOff'), text: i18n('altShiftKTurnsIt') },
      force: true,
    });
  }
});
