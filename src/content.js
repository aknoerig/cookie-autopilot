// Content script (all frames): runs autoconsent, shows the countdown and toasts.
import AutoConsent from '@duckduckgo/autoconsent';
import { classifyButtonTextRegex } from '@duckduckgo/autoconsent/heuristics';
import { DEFAULT_SETTINGS, getSettings, prettyCmp, MODE_LABEL } from './shared.js';
import { createUI } from './ui.js';
import { i18n, q } from './i18n.js';

const isTop = window === window.top;
const ui = createUI();

let settings = { ...DEFAULT_SETTINGS };
const settingsReady = getSettings().then((s) => (settings = s)).catch(() => {});

// 'idle' | 'counting' | 'running' | 'handled' | 'cancelled'
let phase = 'idle';
let confirmed = false; // after the first countdown, follow-up steps (intermediate dialogs) run without another countdown
let current = null; // running countdown
let cancelReason = null;
let pendingRun = null; // cancelled action that can still be run from the toast
let clickLog = [];
let topArmed = false;

const send = (msg) => {
  try {
    return chrome.runtime.sendMessage(msg).catch(() => {});
  } catch {
    return Promise.resolve(); // the extension was reloaded
  }
};

// ---------- Which buttons did autoconsent actually click? ----------
// The content script's isolated world has its own prototypes: the patch only affects
// clicks from this script (autoconsent), not the page's own clicks.
const origClick = HTMLElement.prototype.click;
let blockedPay = null; // button a rule wanted to click but which leads to a subscription or login
HTMLElement.prototype.click = function () {
  if (phase === 'running' && settings.mode === 'reject' && leadsToPayment(this)) {
    blockedPay = blockedPay || this; // never click "Reject & subscribe" and the like
    return;
  }
  if (phase === 'running') {
    const t = labelOf(this);
    if (t) clickLog.push(t);
  }
  return origClick.call(this);
};

// "REJECT" ×5 instead of five times in a row
function formatClicks(log) {
  const parts = [];
  for (const c of log) {
    const last = parts[parts.length - 1];
    if (last && last.text === c) last.n++;
    else parts.push({ text: c, n: 1 });
  }
  return parts.map((p) => `${q(p.text)}${p.n > 1 ? ` ×${p.n}` : ''}`).join(' → ');
}

function labelOf(el) {
  const t = (el.innerText || el.value || el.getAttribute?.('aria-label') || el.title || composedText(el) || '').replace(/\s+/g, ' ').trim();
  return t.length > 60 ? t.slice(0, 57) + '…' : t;
}

// Text as the user sees it, including shadow roots (open and closed) and slotted content.
// innerText stops at shadow boundaries: on joyn.de the buttons are <button><slot></button> inside
// <cmp-button>, nested three shadow roots deep, so innerText is empty for the buttons and for the
// whole banner.
function composedText(node, depth = 0) {
  if (!node || depth > 30) return '';
  const sr = node.nodeType === 1 ? shadowOf(node) : null;
  let out = '';
  for (const c of (sr || node).childNodes) {
    if (c.nodeType === 3) {
      out += c.data;
      continue;
    }
    if (c.nodeType !== 1 || /^(STYLE|SCRIPT|TEMPLATE|NOSCRIPT|LINK)$/.test(c.tagName)) continue;
    if (c.tagName === 'SLOT') {
      const assigned = c.assignedNodes({ flatten: true });
      out += ' ' + (assigned.length ? assigned.map((a) => (a.nodeType === 3 ? a.data : composedText(a, depth + 1))).join(' ') : composedText(c, depth + 1)) + ' ';
      continue;
    }
    if (getComputedStyle(c).display === 'none') continue;
    out += ' ' + composedText(c, depth + 1) + ' ';
  }
  return out.replace(/\s+/g, ' ').trim();
}

// innerText first; the composed text only if that misses (content behind shadow boundaries)
function textMatches(el, re) {
  return re.test(el.innerText || '') || re.test(composedText(el));
}

// ---------- autoconsent ----------
const consent = new AutoConsent((msg) => {
  try {
    observe(msg);
  } catch (e) {
    console.warn('[Cookie Autopilot]', e);
  }
  return send(msg);
});

// Between two checks autoconsent waits for a mutation in the light DOM. Banners in a shadow DOM
// (e.g. ePaaS on bmw.de) change nothing there, so detection stalled for up to 10 s per attempt.
// Hence: check again after 1.5 s at the latest, and wait a little longer for the banner.
{
  const da = consent.domActions;
  const origWaitForMutation = da.waitForMutation.bind(da);
  da.waitForMutation = (selector, timeout) => {
    const m = origWaitForMutation(selector, timeout);
    m.catch(() => {});
    return Promise.race([m, new Promise((r) => setTimeout(r, 1500))]);
  };
  const origWaitForPopup = consent.waitForPopup.bind(consent);
  consent.waitForPopup = (cmp, retries = 20, interval = 500) => origWaitForPopup(cmp, retries, interval);
}

// ---------- Wait until the user sees the tab ----------
// A tab opened in the background is hidden: Chrome throttles its timers and runs no animation
// frames there. The countdown would freeze and then end unseen, and the result toast would close
// before anyone looked. So nothing starts before the tab is visible for the first time; autoconsent
// gets its configuration (and with it the go to look for banners) only then.
// Exception: a follow-up step (e.g. a settings dialog in a new iframe) of an answer whose countdown
// the user already saw in this tab keeps going even if they switched away in the meantime.
const isSeen = () => document.visibilityState === 'visible' && !document.prerendering;
const seen = new Promise((resolve) => {
  if (isSeen()) return resolve();
  const check = () => {
    if (!isSeen()) return;
    document.removeEventListener('visibilitychange', check);
    document.removeEventListener('prerenderingchange', check);
    resolve();
  };
  document.addEventListener('visibilitychange', check);
  document.addEventListener('prerenderingchange', check);
  askConfirmed().then((r) => r.confirmed && resolve());
});

chrome.runtime.onMessage.addListener((msg) => {
  if (typeof msg?.type === 'string' && msg.type.startsWith('ccb:')) {
    onUiMessage(msg);
  } else if (msg?.type === 'initResp') {
    seen.then(() => consent.receiveMessageCallback(msg));
  } else {
    consent.receiveMessageCallback(msg);
  }
  return false;
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'sync' || !changes.settings) return;
  settings = { ...DEFAULT_SETTINGS, ...changes.settings.newValue };
  if (!settings.enabled && current) {
    cancelReason = 'disabled';
    current.cancel();
  }
});

function observe(msg) {
  switch (msg.type) {
    case 'popupFound':
      if (phase === 'idle') onPopupFound();
      break;
    case 'optOutResult':
    case 'optInResult':
      if (phase !== 'running') break;
      if (blockedPay) {
        onBlockedPay(msg.cmp);
      } else if (!msg.result) {
        finishFailed(msg.cmp);
      } else if (consent.foundCmp?.isIntermediate) {
        // intermediate step done: the next dialog is answered without a new countdown
        phase = 'idle';
      }
      break;
    case 'autoconsentDone':
      if (phase === 'running' && blockedPay) onBlockedPay(msg.cmp);
      else if (phase === 'running') finishDone(msg.cmp, msg.isCosmetic);
      break;
  }
}

// The rule wanted to click a subscription/login button (e.g. iubenda "Rifiuta e abbonati"): not clicked
function onBlockedPay(cmpName) {
  const label = labelOf(blockedPay);
  blockedPay = null;
  const wall = findPayWall();
  if (wall) return askAcceptOnly(PAYWALL, wall.accept, 'paywall');
  finishFailed(cmpName, i18n('leadsToPaymentNotClicked', [label]));
}

function onLoginPage() {
  return [...document.querySelectorAll('input[type="password"]')].some(isVisible);
}

const siteOf = (host) => host.split('.').slice(-2).join('.');

async function onPopupFound() {
  phase = 'counting'; // set right away so parallel messages don't start anything twice
  await settingsReady;
  let cmp = await waitFor(() => consent.foundCmp, 3000);
  if (!settings.enabled || !cmp) {
    phase = 'idle';
    return;
  }
  // A banner iframe can be loaded long before the page shows it (bergfex.de: Sourcepoint preloads
  // its message hidden and shows it only after the first scroll). A countdown there would run
  // unseen and end in clicks on invisible buttons. Wait until the frame is rendered.
  if (!(await frameRendered())) {
    phase = 'idle';
    return;
  }
  // A sign-in page right after a page of the same site (e.g. Le Figaro redirects "Refuser" to
  // connect.lefigaro.fr/login): answer nothing here, tell the user instead
  let fromSite = false;
  try {
    fromSite = !!document.referrer && siteOf(new URL(document.referrer).hostname) === siteOf(location.hostname);
  } catch {}
  if (isTop && fromSite && onLoginPage()) {
    phase = 'handled';
    status('needsUser', cmp.name, i18n('signInPageNothingClicked'));
    toast({
      kind: 'warn',
      sticky: true,
      title: i18n('theSiteWantsYouTo'),
      text: i18n('rejectingProbablyNeedsAnAccount'),
      actions: [{ id: 'pause', label: i18n('pauseHere'), secondary: true }],
    });
    return;
  }
  let plan;
  try {
    plan = makePlan(cmp, settings.mode);
    // Text detection can find a banner before its CMP has finished loading (e.g. OneTrust on
    // otto.de with only "OK"). autoconsent then stops looking for rules. Before giving up on an
    // unclear banner, wait a little for a rule that knows it.
    if (cmp.name.startsWith('HEURISTIC') && plan.blocked) {
      const rule = await waitForRuleCmp(RULE_GRACE_MS);
      if (rule) {
        consent.foundCmp = rule;
        cmp = rule;
        plan = makePlan(cmp, settings.mode);
      }
    }
  } catch (e) {
    console.warn('[Cookie Autopilot] makePlan', e);
    return finishFailed(cmp.name, i18n('internalErrorWhileAnalysingThe'));
  }
  try {
    return await startPlan(cmp.name, plan);
  } catch (e) {
    console.warn('[Cookie Autopilot] startPlan', e);
    if (phase !== 'handled') finishFailed(cmp.name, i18n('internalError'));
  }
}

// Top frame: always. Iframe: once it has a size and shows at least one visible button.
// Polls (no event fires inside a frame whose parent element gets display: none removed).
const RENDER_WAIT_MS = 10 * 60 * 1000;
async function frameRendered() {
  if (isTop) return true;
  const rendered = () => innerWidth > 1 && innerHeight > 1 && [...document.querySelectorAll(CLICKABLE)].some(isVisible);
  return !!(await pollFor(() => rendered() || null, RENDER_WAIT_MS, 500));
}

// A rule-based (non-heuristic) CMP whose popup is open, checked every 500 ms for up to `ms`.
const RULE_GRACE_MS = 4000;
async function waitForRuleCmp(ms) {
  const rules = (consent.rules || []).filter(
    (r) => !r.name.startsWith('HEURISTIC') && !r.isCosmetic && r.checkFrameContext(isTop) && (r.hasMatchingUrlPattern() || !r.runContext?.urlPattern),
  );
  const end = Date.now() + ms;
  for (;;) {
    const detected = await Promise.all(rules.map((r) => Promise.resolve().then(() => r.detectCmp()).then((ok) => (ok ? r : null), () => null)));
    for (const r of detected) {
      if (r && (await Promise.resolve().then(() => r.detectPopup()).catch(() => false))) return r;
    }
    if (Date.now() + 500 > end) return null;
    await new Promise((res) => setTimeout(res, 500));
  }
}

// Shared flow: report a limit, or countdown → run / cancel
async function startPlan(cmpName, plan) {
  phase = 'counting';
  if (plan.ask) {
    phase = 'handled';
    return plan.ask();
  }
  if (plan.blocked) {
    phase = 'handled';
    status('needsUser', cmpName, plan.reason);
    toast({
      kind: 'warn',
      title: i18n('yourCall'),
      text: plan.reason,
      actions: [{ id: 'pause', label: i18n('pauseHere'), secondary: true }],
    });
    return;
  }

  if (confirmed || settings.countdownMs <= 0) return execute(plan);
  const remote = await askConfirmed();
  if (remote.confirmed) {
    clickLog.push(...remote.firstClicks);
    return execute(plan, { keepLog: true });
  }

  status('counting', cmpName);
  cancelReason = null;
  const handle = ui.countdown({
    target: plan.target,
    title: plan.title,
    short: plan.short || (settings.mode === 'accept' ? i18n('accept') : i18n('reject')),
    durationMs: settings.countdownMs,
    color: settings.mode === 'accept' ? '#16a34a' : '#2563eb',
  });
  current = handle;
  if (!isTop) send({ type: 'ccb:arm' });
  const off = interveneListeners(handle);
  const result = await handle.done;
  off();
  current = null;
  if (!isTop) send({ type: 'ccb:disarm' });

  if (result === 'go') {
    send({ type: 'ccb:confirm' });
    return execute(plan);
  }

  // cancelled
  phase = 'cancelled';
  if (cancelReason === 'disabled') return;
  const token = Math.random().toString(36).slice(2);
  pendingRun = { token, plan };
  status('cancelled', cmpName);
  toast({
    kind: 'info',
    title: i18n('cancelledBannerStaysOpen'),
    actions: [
      {
        id: `runNow:${token}`,
        label: settings.mode === 'accept' ? i18n('acceptAnyway') : i18n('rejectAnyway'),
      },
    ],
  });
}

async function askConfirmed() {
  try {
    const r = await chrome.runtime.sendMessage({ type: 'ccb:isConfirmed' });
    return { confirmed: !!r?.confirmed, firstClicks: r?.firstClicks || [] };
  } catch {
    return { confirmed: false, firstClicks: [] };
  }
}

function interveneListeners(handle) {
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      cancelReason = 'esc';
      handle.cancel();
      send({ type: 'ccb:cancel', reason: 'esc' });
    }
  };
  const onPointer = (e) => {
    if (ui.isOurs(e.target)) return; // click on the ring → the ring cancels by itself
    cancelReason = 'click';
    handle.cancel();
    send({ type: 'ccb:cancel', reason: 'click' });
  };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('pointerdown', onPointer, true);
  return () => {
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('pointerdown', onPointer, true);
  };
}

async function execute(plan, { keepLog = false } = {}) {
  confirmed = true;
  phase = 'running';
  if (!keepLog) clickLog = [];
  try {
    await Promise.race([chrome.runtime.sendMessage({ type: 'ccb:beforeAnswer' }), sleep(1500)]).catch(() => {});
  } catch {}
  try {
    await plan.run();
  } catch (e) {
    finishFailed(consent.foundCmp?.name);
  }
}

// announce: only report in advance (with deferMs), the run goes on
function finishDone(cmpName, isCosmetic, { title, deferMs, announce = false } = {}) {
  if (!announce) phase = 'handled';
  const clicks = clickLog.length
    ? `${i18n('clicked')}: ${formatClicks(clickLog)}`
    : i18n('answeredThroughTheBannerS');
  if (isCosmetic) {
    status('hidden', cmpName);
    toast({
      kind: 'info',
      title: i18n('hiddenNotAnswered'),
      actions: [{ id: 'report', label: i18n('cookies') }, { id: 'pause', label: i18n('pauseHere'), secondary: true }],
      quiet: true,
    });
    return;
  }
  const st = { state: 'done', cmp: cmpName, detail: clicks, mode: settings.mode };
  const t = {
    kind: 'ok',
    title:
      title ||
      (settings.mode === 'accept'
        ? i18n('accepted')
        : i18n('rejected')),
    text: clickLog.length ? formatClicks(clickLog) : '',
    actions: [{ id: 'report', label: i18n('cookies') }, { id: 'pause', label: i18n('pauseHere'), secondary: true }],
    quiet: true,
  };
  if (deferMs) {
    send({ type: 'ccb:deferredDone', delayMs: deferMs, status: st, toast: settings.toasts ? t : null });
    return;
  }
  send({ type: 'ccb:status', status: st });
  toast(t);
}

function finishFailed(cmpName, reason) {
  if (phase === 'handled' && !reason) return;
  phase = 'handled';
  const partial = clickLog.length ? ` ${i18n('clickedSoFar')}: ${formatClicks(clickLog)}.` : '';
  status('failed', cmpName, partial.trim());
  toast({
    kind: 'warn',
    title: i18n('notAnsweredPleaseChooseYourself'),
    text: reason || i18n('theBannerDidNotReact'),
    actions: [{ id: 'report', label: i18n('cookies') }, { id: 'pause', label: i18n('pauseHere'), secondary: true }],
  });
}

// ---------- Plan: what will be done, and where does the ring point? ----------
function makePlan(cmp, mode) {
  const verb = mode === 'accept' ? i18n('accept') : i18n('reject');

  // Unknown banners found by text detection: only act if there is one unambiguous button
  if (cmp.name.startsWith('HEURISTIC')) {
    const buttons = cmp.popups?.[0]?.buttons || [];
    const want = mode === 'accept' ? 'accept' : 'reject';
    const btn = buttons.find((b) => b.regexClassification === want && b.element && isVisible(b.element) && !leadsToPayment(b.element));
    if (!btn && buttons.some((b) => b.regexClassification === want && b.element && leadsToPayment(b.element))) {
      return {
        blocked: true,
        reason: i18n('onlyButtonLeadsToPayment', [verb]),
      };
    }
    if (!btn && mode === 'reject') {
      const wall = findPayWall(); // only accept or subscribe: offer it as an explicit choice
      if (wall) return { ask: () => askAcceptOnly(PAYWALL, wall.accept, 'paywall') };
    }
    if (!btn) {
      return {
        blocked: true,
        reason:
          mode === 'accept'
            ? i18n('noClearAcceptButtonFound')
            : i18n('noClearRejectButtonFound'),
      };
    }
    return {
      target: btn.element,
      title: i18n('actionLabel', [verb, labelOf(btn.element)]),
      run: () => heuristicClick(btn.element),
    };
  }

  // Sourcepoint settings dialog with accept/reject per purpose (typical for pay-or-okay, e.g. stern.de).
  // The dialog builds up with a delay, so run() decides only when it runs.
  if (cmp.name === 'Sourcepoint-frame' && mode === 'reject' && location.pathname.endsWith('/privacy-manager/index.html')) {
    const save = firstVisible('.sp_choice_type_SAVE_AND_EXIT');
    return {
      target: save,
      title: i18n('planRejectThenSave', [save ? labelOf(save) : i18n('save')]),
      run: async () => {
        if (await waitFor(() => document.querySelector('.pur-buttons-container'), 3000)) return spPurReject(SP_PAYWALL);
        // Some settings dialogs (e.g. faz.net) only offer "Einverstanden": no reject, no save.
        const canReject = firstVisible('.sp_choice_type_SAVE_AND_EXIT, .sp_choice_type_REJECT_ALL');
        const acceptAll = firstVisible('.sp_choice_type_ACCEPT_ALL');
        if (!canReject && acceptAll) return askAcceptOnly(SP_PAYWALL, acceptAll);
        return consent.receiveMessageCallback({ type: 'optOut' });
      },
    };
  }

  // Sourcepoint banner that only offers "accept", with no reject and no settings
  // (e.g. golem.de: rejecting only via a subscription outside the banner). autoconsent would search forever.
  if (cmp.name === 'Sourcepoint-frame' && mode === 'reject' && !location.pathname.endsWith('/privacy-manager/index.html')) {
    const accept = firstVisible('.sp_choice_type_11');
    const other = firstVisible('.sp_choice_type_12, .sp_choice_type_13, [data-choice]:not([class*="sp_choice_type_"])');
    if (accept && !other) return { ask: () => askAcceptOnly(SP_PAYWALL, accept, 'banner') };
  }

  // The rule can only hide the banner
  if (cmp.isCosmetic) {
    if (mode === 'accept') {
      // e.g. BBC "Yes, I agree": if there is exactly one accept button, click it
      const t = predictTarget(cmp, 'accept');
      if (t && t.kind === 'accept' && !leadsToPayment(t.el)) {
        return { target: t.el, title: i18n('actionLabel', [verb, labelOf(t.el)]), run: () => heuristicClick(t.el) };
      }
      return { blocked: true, reason: i18n('thereIsOnlyAHide') };
    }
    return {
      target: null,
      title: i18n('hideBanner'),
      short: i18n('hide'),
      run: () => consent.receiveMessageCallback({ type: 'optOut' }),
    };
  }

  // Known banner with a rule
  const t = targetFromRule(cmp, mode) || predictTarget(cmp, mode);
  if (t && mode === 'reject' && leadsToPayment(t.el)) {
    const wall = findPayWall();
    if (wall) return { ask: () => askAcceptOnly(PAYWALL, wall.accept, 'paywall') };
    return { blocked: true, reason: i18n('leadsToPayment', [labelOf(t.el)]) };
  }
  const run = () => consent.receiveMessageCallback({ type: mode === 'accept' ? 'optIn' : 'optOut' });
  if (t) {
    const label = labelOf(t.el);
    const title = t.kind === 'settings' ? i18n('actionViaLabel', [verb, label]) : i18n('actionLabel', [verb, label]);
    return { target: t.el, title, run };
  }
  return {
    target: null,
    title: `${MODE_LABEL[mode]} · ${prettyCmp(cmp.name)}`,
    run,
  };
}

// We never click buttons like "Reject & subscribe" or "Log in with Contentpass"
// de/en/fr/it/es/pl: subscribe, pay, sign in ("płacić" is left out on purpose: "Nie chcę płacić" means "I don't want to pay")
const PAYMENT_RE =
  /abonn|abbona|\babo\b|subscri|purchase|\bbuy\b|acheter|comprar|acquist|suscri|subskryp|abonament|contentpass|kaufen|bezahl|\bpay\b|\bpur\b|zapłac|płacę|einlogg|anmelden|login|log in|sign in|se connecter|connexion|inicia sesión|iniciar sesión|\baccedi\b|zaloguj/i;
function leadsToPayment(el) {
  return PAYMENT_RE.test(labelOf(el));
}

// ---------- Contentpass (pay-or-okay, e.g. mtb-news.de, heise.de) ----------
// Rejecting is impossible there without a subscription: "Reject all" in the settings is refused
// and the banner comes back. So: consent in "Accept all" mode, otherwise ask the user.
const CONTENTPASS = 'contentpass';

async function watchContentpass() {
  const params = new URLSearchParams(location.search);
  if (isTop || !/^\/first-layer\/?$/.test(location.pathname) || !(params.has('planId') && params.has('propertyId'))) return;
  if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
  await seen;
  const accept = await waitFor(
    () =>
      [...document.querySelectorAll('button, a, [role="button"]')].find(
        (b) => isVisible(b) && classifyButtonTextRegex(labelOf(b)) === 'accept' && !leadsToPayment(b),
      ),
    15000,
  );
  await settingsReady;
  const cfg = await waitFor(() => {
    try {
      return consent.config;
    } catch {
      return null;
    }
  }, 5000);
  if (!accept || !settings.enabled || !cfg?.enabled || phase !== 'idle') return;

  const prior = await askConfirmed();
  if (prior.attempts > 0) {
    return startPlan(CONTENTPASS, { blocked: true, reason: i18n('bannerCameBack') });
  }
  if (settings.mode === 'accept') {
    return startPlan(CONTENTPASS, {
      target: accept,
      title: i18n('actionLabel', [i18n('accept'), labelOf(accept)]),
      run: () => {
        send({ type: 'ccb:flowStart', cmp: CONTENTPASS, mode: settings.mode, timeoutMs: 8000, clicks: [] });
        return clickAndConfirm(accept, CONTENTPASS);
      },
    });
  }

  // "Essential only": impossible without a subscription → leave it to the user, with consent as an explicit option
  phase = 'cancelled';
  const token = Math.random().toString(36).slice(2);
  pendingRun = { token, plan: { run: () => clickAndConfirm(accept, CONTENTPASS, { title: i18n('consentedAdsTracking') }) } };
  status('needsUser', CONTENTPASS, i18n('rejectingRequiresASubscription'));
  toast({
    kind: 'warn',
    sticky: true,
    title: ESSENTIAL_NEEDS_SUB(),
    text: i18n('contentpassWithoutASubscriptionOnly'),
    actions: [
      { id: `runNow:${token}`, label: i18n('clickLabel', [labelOf(accept)]) },
      { id: 'pause', label: i18n('pauseHere'), secondary: true },
    ],
  });
}

// ---------- Custom pay-or-okay walls (e.g. kicker.de) ----------
// Some sites show their own wall instead of the CMP banner: "Accept & continue" or buy a subscription.
// autoconsent detects the CMP behind it (e.g. Usercentrics), but its banner never becomes visible.
// So while nothing has happened yet, we look for an overlay with exactly this pattern.
const PAYWALL = 'Pay or Okay';

function overlayOf(el) {
  let n = el;
  while (n && n !== document.documentElement && n !== document.body) {
    if (n.nodeType === 1) {
      if (n.tagName === 'DIALOG' || n.getAttribute('aria-modal') === 'true' || /dialog/.test(n.getAttribute('role') || '')) return n;
      const pos = getComputedStyle(n).position;
      if (pos === 'fixed' || pos === 'sticky') return n;
    }
    n = n.parentNode || n.host;
  }
  return null;
}

// A banner whose CMP autoconsent detects but never reports as open (e.g. Didomi with a custom
// UI on leboncoin.fr): exactly one matching button in an overlay with cookie text
const CONSENT_TEXT = /cookie|traceur|tracker|tracking|consent|consenso|einwillig|zgod|partenaires|partners|partner/i;
function findConsentButton(want) {
  const hits = collectButtons([document.documentElement]).filter((b) => {
    if (b.kind !== want || leadsToPayment(b.el)) return false;
    const box = overlayOf(b.el);
    return box && textMatches(box, CONSENT_TEXT);
  });
  const labels = new Set(hits.map((h) => labelOf(h.el).toLowerCase()));
  return labels.size === 1 ? hits[0].el : null;
}

function findPayWall() {
  const buttons = collectButtons([document.documentElement]);
  for (const b of buttons) {
    if (b.kind !== 'accept' || leadsToPayment(b.el)) continue;
    const box = overlayOf(b.el);
    if (!box) continue;
    const inBox = buttons.filter((c) => composedContains(box, c.el));
    if (inBox.some((c) => c.kind === 'reject' && !leadsToPayment(c.el))) return null; // a real reject exists → not our case
    if (!inBox.some((c) => leadsToPayment(c.el))) continue;
    if (!textMatches(box, /werbung|tracking|cookie|daten|dati\b|datos|donn[ée]es|dane|advert|pubblicit|publicid|reklam|personali[sz]|consen|zustimm|zgod/i)) continue;
    return { box, accept: b.el };
  }
  return null;
}

async function watchPayWall() {
  if (!isTop) return;
  if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
  await seen;
  await settingsReady;
  // give autoconsent the first chance (it stops looking after ~20 s); after that keep looking every
  // second until ~30 s after load, then every 3 s for up to 3 min (joyn.de: banner after 8–20 s)
  for (let i = 0; i < 26 + 50; i++) {
    await sleep(i === 0 ? 4000 : i < 26 ? 1000 : 3000);
    if (phase !== 'idle') return;
    let cfgEnabled = false;
    try {
      cfgEnabled = !!consent.config?.enabled; // false on paused sites
    } catch {}
    if (!settings.enabled || !cfgEnabled) continue;
    const hit = findPayWall();
    if (!hit) {
      const btn = findConsentButton(settings.mode === 'accept' ? 'accept' : 'reject');
      if (!btn) continue;
      phase = 'counting';
      const verb = settings.mode === 'accept' ? i18n('accept') : i18n('reject');
      return startPlan(consent.foundCmp?.name || 'HEURISTIC', { target: btn, title: i18n('actionLabel', [verb, labelOf(btn)]), run: () => heuristicClick(btn) });
    }
    phase = 'counting';
    if (settings.mode === 'accept') {
      const accept = hit.accept;
      return startPlan(PAYWALL, {
        target: accept,
        title: i18n('actionLabel', [i18n('accept'), labelOf(accept)]),
        run: () => {
          send({ type: 'ccb:flowStart', cmp: PAYWALL, mode: settings.mode, timeoutMs: 8000, clicks: [] });
          return clickAndConfirm(accept, PAYWALL);
        },
      });
    }
    return askAcceptOnly(PAYWALL, hit.accept, 'paywall');
  }
}

// ---------- Sourcepoint pay-or-okay ----------
// autoconsent deliberately skips Sourcepoint banners with a subscription option. If there are
// settings, we reject all optional purposes in the settings dialog. Otherwise the user decides.
const SP_PAYWALL = 'Sourcepoint (Pay or Okay)';
const ESSENTIAL_NEEDS_SUB = () => i18n('fullRejectNeedsASubscription');

function firstVisible(sel) {
  return [...document.querySelectorAll(sel)].find(isVisible) || null;
}

async function watchSourcepointMessage() {
  if (isTop || location.pathname !== '/index.html' || !new URLSearchParams(location.search).has('message_id')) return;
  if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
  await seen;
  if (!(await frameRendered())) return;
  const ready = await waitFor(() => firstVisible('.sp_choice_type_11,.sp_choice_type_12,.sp_choice_type_13'), 15000);
  if (!ready || !document.querySelector('.sp_choice_type_9')) return; // normal banner → autoconsent
  await settingsReady;
  const cfg = await waitFor(() => {
    try {
      return consent.config;
    } catch {
      return null;
    }
  }, 5000);
  if (!settings.enabled || !cfg?.enabled || phase !== 'idle') return;

  const mode = settings.mode;
  const accept = firstVisible('.sp_choice_type_11');
  const reject = firstVisible('.sp_choice_type_13');
  // Settings are not always a button: mein-schoener-garten.de has only a text link
  // "Datenschutzeinstellungen" (a [data-choice] link without a choice-type class, like autoconsent's selector)
  const manages = [...document.querySelectorAll('.sp_choice_type_12, [data-choice]:not([class*="sp_choice_type_"])')].filter(isVisible);
  const manage =
    manages.find((b) => classifyButtonTextRegex(labelOf(b)) === 'settings') || manages.find((b) => b.matches('.sp_choice_type_12')) || null;
  const prior = await askConfirmed();
  let plan;
  if (prior.attempts > 0) {
    // the banner is back after our run → don't click in circles
    plan = {
      blocked: true,
      reason: i18n('bannerCameBackAfterSave'),
    };
  } else if (mode === 'accept') {
    plan = accept
      ? { target: accept, title: i18n('actionLabel', [i18n('accept'), labelOf(accept)]), run: () => clickAndFinish(accept) }
      : { blocked: true, reason: i18n('noAcceptButtonFound') };
  } else if (reject) {
    plan = { target: reject, title: i18n('actionLabel', [i18n('reject'), labelOf(reject)]), run: () => clickAndFinish(reject) };
  } else if (manage) {
    const label = labelOf(manage);
    plan = {
      target: manage,
      title: i18n('actionViaLabel', [i18n('reject'), label]),
      run: () => {
        send({ type: 'ccb:flowStart', cmp: SP_PAYWALL, mode, timeoutMs: 15000, clicks: [label] });
        manage.click();
        phase = 'handled'; // continues in the settings iframe
      },
    };
  } else {
    plan = { blocked: true, reason: i18n('onlyAcceptOrASubscription') };
  }
  return startPlan(SP_PAYWALL, plan);
}

// Click and report success with a delay: Sourcepoint removes the iframe after the click (which kills
// this script). If the button stays visible, the click had no effect → withdraw the success.
async function clickAndConfirm(el, cmpName, opts = {}) {
  el.click(); // report within the same task; the iframe only disappears afterwards
  finishDone(cmpName, false, { ...opts, deferMs: 2500 });
  await sleep(1800);
  if (el.isConnected && isVisible(el)) {
    send({ type: 'ccb:cancelDeferred' });
    finishFailed(cmpName, opts.failReason || i18n('wasClickedButTheBanner', [labelOf(el)]));
  }
}

function clickAndFinish(el) {
  return clickAndConfirm(el, SP_PAYWALL);
}

// Settings dialog with accept/reject per purpose. We do NOT consent on our own to purposes the
// site marks as "required for free use": without allowRequired we ask the user; with
// allowRequired (the user's click in the toast) we consent to those only.
async function spPurReject(cmpName, { allowRequired = false } = {}) {
  const containers = [...document.querySelectorAll('.pur-buttons-container')];
  const all = containers.flatMap((r) => [...r.querySelectorAll('button')]);
  const counts = {};
  for (const b of all) {
    const c = getComputedStyle(b).backgroundColor;
    counts[c] = (counts[c] || 0) + 1;
  }
  const neutral = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
  const isActive = (b) => getComputedStyle(b).backgroundColor !== neutral;
  const kindOf = (b) => classifyButtonTextRegex(labelOf(b));
  const nameOf = (row) =>
    (row.querySelector('h2, .accordion')?.innerText || row.innerText || '')
      .split('\n')[0]
      .replace(/\(Erforderlich[^)]*\)/i, '')
      .replace(/\*/g, '')
      .trim()
      .slice(0, 70);

  const rows = containers.map((c) => {
    const row = c.closest('.stack-row') || c.parentElement;
    const btns = [...c.querySelectorAll('button')];
    return {
      row,
      name: nameOf(row),
      required: !!row.querySelector('.required-consent, [aria-label="Required For Consent"]'),
      yes: btns.find((b) => kindOf(b) === 'accept' && isVisible(b)),
      no: btns.find((b) => kindOf(b) === 'reject' && isVisible(b)),
    };
  });

  const required = rows.filter((r) => r.required);
  if (required.length && !allowRequired) {
    return askForRequired(cmpName, required.map((r) => r.name));
  }

  const stuck = [];
  for (const r of rows) {
    if (r.required) {
      if (r.yes && !isActive(r.yes)) {
        r.yes.click();
        await sleep(80);
      }
      continue;
    }
    if (r.no && !isActive(r.no)) {
      r.no.click();
      await sleep(80);
    }
  }

  await sleep(250);
  const save = firstVisible('.sp_choice_type_SAVE_AND_EXIT');
  if (!save) return finishFailed(cmpName, i18n('noSaveButtonFound'));
  const isLocked = () => save.disabled || save.getAttribute('aria-disabled') === 'true' || getComputedStyle(save).pointerEvents === 'none';

  // Some sites (e.g. zeit.de) don't mark required purposes but keep "Save" disabled until you
  // accept the purposes that can only be accepted, not rejected.
  let implied = [];
  if (isLocked()) {
    implied = rows.filter((r) => !r.required && r.yes && !r.no && !isActive(r.yes));
    if (implied.length && !allowRequired) return askForRequired(cmpName, implied.map((r) => r.name), labelOf(save));
    for (const r of implied) {
      r.yes.click();
      await sleep(80);
    }
    await sleep(250);
  }
  for (const r of rows) if (!r.required && !implied.includes(r) && r.yes && isActive(r.yes) && !r.no) stuck.push(r.name);
  if (stuck.length) return finishFailed(cmpName, `${i18n('thesePurposesCouldNotBe')}: ${stuck.join('; ')}.`);
  if (isLocked()) {
    return finishFailed(
      cmpName,
      i18n('staysDisabledTheSiteApparently', [labelOf(save)]),
    );
  }
  const n = required.length + implied.length;
  return clickAndConfirm(save, cmpName, {
    title: n ? i18n('consentedOnlyToRequiredPurposes', [n]) : undefined,
    failReason: i18n('wasClickedButTheDialog', [labelOf(save)]),
  });
}

// Settings dialog without reject/save: don't guess, only offer "Einverstanden" as the user's click
function askAcceptOnly(cmpName, accept, where = 'settings') {
  phase = 'cancelled';
  const token = Math.random().toString(36).slice(2);
  pendingRun = {
    token,
    plan: { keepLog: true, run: () => clickAndConfirm(accept, cmpName, { title: i18n('consentedAdsTracking') }) },
  };
  const banner = where === 'banner';
  const paywall = where === 'paywall';
  status(
    'needsUser',
    cmpName,
    paywall
      ? i18n('rejectingRequiresASubscription')
      : banner
        ? i18n('bannerOffersNoWayTo')
        : i18n('settingsOfferNoWayTo'),
  );
  toast({
    kind: 'warn',
    sticky: true,
    title: banner ? i18n('noWayToRejectHere') : ESSENTIAL_NEEDS_SUB(),
    text: paywall
      ? i18n('onlyOrASubscription', [labelOf(accept)])
      : banner
        ? i18n('theBannerOnlyOffersNo', [labelOf(accept)])
        : i18n('theSettingsOnlyOfferNo', [labelOf(accept)]),
    actions: [
      { id: `runNow:${token}`, label: i18n('clickLabel', [labelOf(accept)]) },
      { id: 'pause', label: i18n('pauseHere'), secondary: true },
    ],
  });
}

// lockedSave set = purposes are not marked but inferred from the disabled save button
function askForRequired(cmpName, names, lockedSave) {
  phase = 'cancelled';
  const token = Math.random().toString(36).slice(2);
  pendingRun = { token, plan: { keepLog: true, run: () => spPurReject(cmpName, { allowRequired: true }) } };
  const list = names.map((n) => `• ${n}`).join('\n');
  status('needsUser', cmpName, i18n('freeAccessOnlyWithConsent', [names.length]));
  toast({
    kind: 'warn',
    sticky: true,
    title: ESSENTIAL_NEEDS_SUB(),
    text: lockedSave
      ? i18n('restRejectedStaysDisabledUntil', [lockedSave, list])
      : i18n('freeAccessOnlyIfYou', [list]),
    actions: [
      { id: `runNow:${token}`, label: i18n('acceptThese', [names.length]) },
      { id: 'pause', label: i18n('pauseHere'), secondary: true },
    ],
  });
}

async function heuristicClick(el) {
  const cmpName = consent.foundCmp?.name || 'HEURISTIC';
  const box = overlayOf(el);
  // If the click leads to a separate settings page (e.g. kleinanzeigen.de/gdpr), continue there
  if (settings.mode === 'reject') rememberContinuation(cmpName, labelOf(el));
  // Some pages reload right after the answer is saved (joyn.de), which ends this script before it
  // can report. So every click announces success in advance (shown after the reload); the
  // announcement is withdrawn as soon as this script reports by itself.
  const announce = () => finishDone(cmpName, false, { deferMs: 8000, announce: true }); // > the longest wait below
  const report = (ok) => {
    send({ type: 'ccb:cancelDeferred' });
    ok ? finishDone(cmpName, false) : finishFailed(cmpName);
  };
  el.click();
  announce();
  await sleep(1200);
  forgetContinuation();
  // "Reject" opens a second layer "pay or accept after all" (e.g. wp.pl)
  const wall = settings.mode === 'reject' && findPayWall();
  if (wall) {
    send({ type: 'ccb:cancelDeferred' });
    return askAcceptOnly(PAYWALL, wall.accept, 'paywall');
  }
  // "Reject or settings" opens a second layer in the same banner with the actual reject button
  // (joyn.de: "Ablehnen oder Einstellungen" → "Einwilligungen ablehnen wie ausgewählt"). Only an
  // unambiguous reject button that has not been clicked yet; at most two more layers.
  // The layer can take a while to build (joyn.de loads the vendor list first), so wait for it.
  const boxOpen = () => box && box.isConnected && isVisible(box);
  let last = el;
  const clicked = new Set([labelOf(el).toLowerCase()]);
  for (let layer = 0; settings.mode === 'reject' && layer < 2; layer++) {
    const next = await pollFor(() => (!boxOpen() ? 'gone' : uniqueButton([box], 'reject', clicked)), 4000, 300);
    if (!next || next === 'gone') break;
    clicked.add(labelOf(next).toLowerCase());
    next.click();
    announce();
    last = next;
    await sleep(1200);
  }
  // Done once the clicked button is gone and the banner no longer offers consent buttons
  // (the button alone is not enough: joyn.de replaces it with the next layer's buttons)
  const stillAsks = boxOpen() && collectButtons([box]).some((b) => b.kind === 'accept' || b.kind === 'reject');
  report((!last.isConnected || !isVisible(last)) && !stillAsks);
}

// The one button of a kind (by label) among the visible buttons under roots, or null if there
// is none or several different ones. Never one that leads to a subscription or login.
// Real buttons win over links in running text (joyn.de's second layer has a text link "ablehnen"
// next to the button "Einwilligungen ablehnen wie ausgewählt").
function uniqueButton(roots, want, skipLabels = new Set()) {
  const hits = collectButtons(roots).filter((b) => b.kind === want && !leadsToPayment(b.el) && !skipLabels.has(labelOf(b.el).toLowerCase()));
  const buttons = hits.filter((b) => b.el.tagName !== 'A' || b.el.getAttribute('role') === 'button');
  const pool = buttons.length ? buttons : hits;
  const labels = new Set(pool.map((h) => labelOf(h.el).toLowerCase()));
  return labels.size === 1 ? pool[0].el : null;
}

// ---------- Continue after navigation ----------
// Some banners have, instead of "Reject", a button like "reject, change or withdraw" that leads to a
// separate settings page, which then says "Reject all and continue". The countdown has already run,
// so we click there without a new countdown, but only an unambiguous reject button.
const CONT_KEY = 'cookie-autopilot:continue';

function rememberContinuation(cmpName, label) {
  try {
    sessionStorage.setItem(CONT_KEY, JSON.stringify({ cmpName, label, at: Date.now(), host: location.hostname }));
  } catch {}
}

function forgetContinuation() {
  try {
    sessionStorage.removeItem(CONT_KEY);
  } catch {}
}

async function watchContinuation() {
  if (!isTop) return;
  let cont = null;
  try {
    cont = JSON.parse(sessionStorage.getItem(CONT_KEY) || 'null');
  } catch {}
  if (!cont) return;
  forgetContinuation();
  if (Date.now() - cont.at > 20000 || cont.host !== location.hostname) return;
  send({ type: 'ccb:cancelDeferred' }); // the click's advance report: this page reports by itself
  if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
  await seen;
  await settingsReady;
  if (!settings.enabled || settings.mode !== 'reject') return;
  const pick = await pollFor(() => {
    if (phase !== 'idle') return 'busy';
    const rejects = collectButtons([document.documentElement]).filter((c) => c.kind === 'reject' && !leadsToPayment(c.el));
    if (!rejects.length) return null;
    // "Reject all …" before other reject buttons; several different ones without "all" → don't guess
    const all = rejects.filter((c) => /\balle|\ball\b/i.test(labelOf(c.el)));
    const texts = new Set((all.length ? all : rejects).map((c) => labelOf(c.el).toLowerCase()));
    return texts.size === 1 ? (all.length ? all : rejects)[0].el : 'ambiguous';
  }, 8000, 300);
  if (!pick || pick === 'busy') return;
  if (pick === 'ambiguous') {
    phase = 'handled';
    status('needsUser', cont.cmpName, i18n('settingsPageNoClearReject'));
    return toast({
      kind: 'warn',
      title: i18n('yourCall'),
      text: i18n('severalRejectButtonsOnThe'),
      actions: [{ id: 'pause', label: i18n('pauseHere'), secondary: true }],
    });
  }
  // The page must wire up its buttons first (hydration), otherwise the click does nothing
  if (document.readyState !== 'complete') await new Promise((r) => window.addEventListener('load', r, { once: true }));
  await sleep(800);
  if (phase !== 'idle' || !pick.isConnected) return;
  phase = 'running';
  clickLog = [cont.label];
  pick.click();
  finishDone(cont.cmpName, false, { deferMs: 3000 }); // the page usually reloads right away
  await sleep(1500);
  if (pick.isConnected && isVisible(pick)) {
    send({ type: 'ccb:cancelDeferred' });
    finishFailed(cont.cmpName);
  }
}

// Predicts a button only if it is unambiguous; otherwise a pill instead of the ring.
// Which button will the rule click first? Follows the rule's steps (including "if") the way
// autoconsent is about to run them. Also finds buttons in shadow DOM (selector chains).
function targetFromRule(cmp, mode) {
  const steps = cmp.rule?.[mode === 'accept' ? 'optIn' : 'optOut'];
  if (!Array.isArray(steps)) return null;
  const find = (sel) => {
    try {
      return consent.domActions.elementSelector(sel).filter((e) => e instanceof Element);
    } catch {
      return [];
    }
  };
  const clicks = [];
  const walk = (list) => {
    for (const step of list || []) {
      if (step.if) {
        const cond = step.if.exists ? find(step.if.exists).length > 0 : step.if.visible ? find(step.if.visible).some(isVisible) : null;
        if (cond === null) return false; // a condition we cannot predict
        if (walk(cond ? step.then : step.else) === false) return false;
        continue;
      }
      const sel = step.waitForThenClick || step.click;
      if (sel) clicks.push(sel);
    }
    return true;
  };
  if (walk(steps) === false || !clicks.length) return null;
  const el = find(clicks[0]).find(isVisible);
  if (!el) return null;
  return { el, kind: clicks.length > 1 ? 'settings' : mode === 'accept' ? 'accept' : 'reject' };
}

function predictTarget(cmp, mode) {
  const order = mode === 'accept' ? ['accept'] : ['reject', 'settings'];
  const containers = [];
  for (const sel of cmp.prehideSelectors || []) {
    try {
      document.querySelectorAll(sel).forEach((e) => isVisible(e) && containers.push(e));
    } catch {}
  }
  let pick = containers.length ? choose(collectButtons(containers), order) : null;
  if (!pick) pick = choose(collectButtons([document.documentElement]).filter((c) => inOverlay(c.el)), mode === 'accept' ? ['accept'] : ['reject']);
  return pick;
}

function choose(cands, order) {
  for (const kind of order) {
    const hits = cands.filter((c) => c.kind === kind);
    if (hits.length) return hits[0];
  }
  return null;
}

const CLICKABLE = 'button, a, [role="button"], input[type="button"], input[type="submit"]';

// chrome.dom.openOrClosedShadowRoot throws on SVG and other non-HTML elements
function shadowOf(el) {
  if (el.shadowRoot) return el.shadowRoot;
  if (!(el instanceof HTMLElement)) return null;
  try {
    return chrome.dom?.openOrClosedShadowRoot?.(el) || null;
  } catch {
    return null;
  }
}

// autoconsent's text detection misses many it/es/pl buttons ("Accetta e continua", "Acepto", "Rifiuta")
const ACCEPT_EXTRA = /\b(accett\w*|acept\w*|akceptuj\w*|accepter|j'accepte|aceito|accepteren|akkoord|zgadzam)\b/i;
const REJECT_EXTRA = /\b(rifiut\w*|rechaz\w*|odrzuc\w*|refuser|rejeitar|weiger\w*|ablehnen)\b/i;
function kindOf(text) {
  const k = classifyButtonTextRegex(text);
  if (k !== 'other') return k;
  const a = ACCEPT_EXTRA.test(text);
  const r = REJECT_EXTRA.test(text);
  return a && !r ? 'accept' : r && !a ? 'reject' : 'other';
}

function collectButtons(roots) {
  const out = [];
  const seen = new Set();
  const visit = (root) => {
    root.querySelectorAll(CLICKABLE).forEach((el) => {
      if (seen.has(el) || !isVisible(el)) return;
      seen.add(el);
      const text = labelOf(el);
      if (!text || text.length > 60) return;
      out.push({ el, kind: kindOf(text) });
    });
    root.querySelectorAll('*').forEach((el) => {
      const sr = shadowOf(el);
      if (sr) visit(sr);
    });
  };
  for (const r of roots) {
    const sr = shadowOf(r);
    if (sr) visit(sr);
    visit(r);
  }
  return out;
}

// Node.contains across shadow boundaries
function composedContains(container, node) {
  for (let n = node; n; n = n.parentNode || n.host) if (n === container) return true;
  return false;
}

function inOverlay(el) {
  let n = el;
  while (n && n !== document.documentElement) {
    if (n.nodeType === 1) {
      if (n.tagName === 'DIALOG' || n.getAttribute('aria-modal') === 'true' || /dialog/.test(n.getAttribute('role') || '')) return true;
      const pos = getComputedStyle(n).position;
      if (pos === 'fixed' || pos === 'sticky') return true;
    }
    n = n.parentNode || n.host; // walk up through shadow roots
  }
  return false;
}

function isVisible(el) {
  if (!el?.isConnected) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return false;
  const s = getComputedStyle(el);
  return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05;
}

watchSourcepointMessage().catch((e) => console.warn('[Cookie Autopilot]', e));
watchContentpass().catch((e) => console.warn('[Cookie Autopilot]', e));
watchPayWall().catch((e) => console.warn('[Cookie Autopilot]', e));
watchContinuation().catch((e) => console.warn('[Cookie Autopilot]', e));

// ---------- UI messages ----------
function onUiMessage(msg) {
  switch (msg.type) {
    case 'ccb:showToast':
      if (isTop) showToastHere(msg.toast);
      break;
    case 'ccb:cancel':
      if (current) {
        cancelReason = msg.reason || 'remote';
        current.cancel();
      }
      disarmTop();
      break;
    case 'ccb:arm':
      if (isTop) armTop();
      break;
    case 'ccb:disarm':
      disarmTop();
      break;
    case 'ccb:runNow':
      if (pendingRun?.token === msg.token) {
        const { plan } = pendingRun;
        pendingRun = null;
        execute(plan, { keepLog: !!plan.keepLog });
      }
      break;
  }
}

// Countdown runs in an iframe: Esc or a click in the top frame still cancels
const topKey = (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopImmediatePropagation();
    send({ type: 'ccb:cancel', reason: 'esc' });
  }
};
const topPointer = (e) => {
  if (!ui.isOurs(e.target)) send({ type: 'ccb:cancel', reason: 'click' });
};
function armTop() {
  if (topArmed) return;
  topArmed = true;
  window.addEventListener('keydown', topKey, true);
  window.addEventListener('pointerdown', topPointer, true);
}
function disarmTop() {
  if (!topArmed) return;
  topArmed = false;
  window.removeEventListener('keydown', topKey, true);
  window.removeEventListener('pointerdown', topPointer, true);
}

// ---------- Toasts & Status ----------
function toast(t) {
  if (t.quiet && !settings.toasts) return; // success notes can be turned off, warnings cannot
  if (isTop) showToastHere(t);
  else send({ type: 'ccb:toast', toast: t });
}

function showToastHere(t) {
  const show = () => ui.toast(t, (id) => send({ type: 'ccb:toastAction', id }));
  if (document.documentElement) show();
  else document.addEventListener('DOMContentLoaded', show, { once: true });
}

function status(state, cmp, detail) {
  send({ type: 'ccb:status', status: { state, cmp, detail, mode: settings.mode } });
}

// ---------- Helpers ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function pollFor(fn, timeout, interval) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(interval);
  }
  return fn();
}

async function waitFor(fn, timeout) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(50);
  }
  return fn();
}
