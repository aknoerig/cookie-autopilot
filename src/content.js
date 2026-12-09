// Content-Script (alle Frames): betreibt autoconsent, zeigt Countdown und Toasts.
import AutoConsent from '@duckduckgo/autoconsent';
import { classifyButtonTextRegex } from '@duckduckgo/autoconsent/heuristics';
import { DEFAULT_SETTINGS, getSettings, prettyCmp, MODE_LABEL } from './shared.js';
import { createUI } from './ui.js';
import { L, q } from './i18n.js';

const isTop = window === window.top;
const ui = createUI();

let settings = { ...DEFAULT_SETTINGS };
const settingsReady = getSettings().then((s) => (settings = s)).catch(() => {});

// 'idle' | 'counting' | 'running' | 'handled' | 'cancelled'
let phase = 'idle';
let confirmed = false; // nach dem ersten Countdown laufen Folgeschritte (Zwischen-Dialoge) ohne erneuten Countdown
let current = null; // laufender Countdown
let cancelReason = null;
let pendingRun = null; // abgebrochene Aktion, die per Toast doch noch ausgeführt werden kann
let clickLog = [];
let topArmed = false;

const send = (msg) => {
  try {
    return chrome.runtime.sendMessage(msg).catch(() => {});
  } catch {
    return Promise.resolve(); // Extension wurde neu geladen
  }
};

// ---------- Welche Knöpfe hat autoconsent wirklich geklickt? ----------
// Die isolierte Welt des Content-Scripts hat eigene Prototypen: das Patchen betrifft nur
// Klicks aus diesem Script (autoconsent), nicht die der Seite.
const origClick = HTMLElement.prototype.click;
let blockedPay = null; // Knopf, den eine Regel klicken wollte, der aber zu Abo/Login führt
HTMLElement.prototype.click = function () {
  if (phase === 'running' && settings.mode === 'reject' && leadsToPayment(this)) {
    blockedPay = blockedPay || this; // nie auf „Ablehnen & abonnieren“ o. Ä. klicken
    return;
  }
  if (phase === 'running') {
    const t = labelOf(this);
    if (t) clickLog.push(t);
  }
  return origClick.call(this);
};

// „ABLEHNEN“ ×5 statt fünfmal hintereinander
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
  const t = (el.innerText || el.value || el.getAttribute?.('aria-label') || el.title || '').replace(/\s+/g, ' ').trim();
  return t.length > 60 ? t.slice(0, 57) + '…' : t;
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

// autoconsent wartet zwischen zwei Prüfungen auf eine DOM-Änderung im normalen DOM. Banner im
// Shadow DOM (z. B. ePaaS auf bmw.de) ändern dort nichts – dann hing die Erkennung bis zu 10 s je
// Versuch. Deshalb spätestens nach 1,5 s weiterprüfen, und etwas länger auf das Banner warten.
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

chrome.runtime.onMessage.addListener((msg) => {
  if (typeof msg?.type === 'string' && msg.type.startsWith('ccb:')) {
    onUiMessage(msg);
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
        // Zwischenschritt geschafft – der nächste Dialog wird ohne neuen Countdown beantwortet
        phase = 'idle';
      }
      break;
    case 'autoconsentDone':
      if (phase === 'running' && blockedPay) onBlockedPay(msg.cmp);
      else if (phase === 'running') finishDone(msg.cmp, msg.isCosmetic);
      break;
  }
}

// Die Regel wollte einen Abo-/Login-Knopf klicken (z. B. iubenda „Rifiuta e abbonati“): nicht geklickt
function onBlockedPay(cmpName) {
  const label = labelOf(blockedPay);
  blockedPay = null;
  const wall = findPayWall();
  if (wall) return askAcceptOnly(PAYWALL, wall.accept, 'paywall');
  finishFailed(cmpName, L(`${q(label)} führt zu Abo oder Login – nicht geklickt.`, `${q(label)} leads to a subscription or sign-in – not clicked.`));
}

function onLoginPage() {
  return [...document.querySelectorAll('input[type="password"]')].some(isVisible);
}

const siteOf = (host) => host.split('.').slice(-2).join('.');

async function onPopupFound() {
  phase = 'counting'; // sofort belegen, damit parallele Meldungen nichts doppelt starten
  await settingsReady;
  const cmp = await waitFor(() => consent.foundCmp, 3000);
  if (!settings.enabled || !cmp) {
    phase = 'idle';
    return;
  }
  // Anmeldeseite direkt nach einer Seite derselben Website (z. B. Le Figaro leitet „Refuser“ auf
  // connect.lefigaro.fr/login um): hier nichts beantworten, sondern Bescheid sagen
  let fromSite = false;
  try {
    fromSite = !!document.referrer && siteOf(new URL(document.referrer).hostname) === siteOf(location.hostname);
  } catch {}
  if (isTop && fromSite && onLoginPage()) {
    phase = 'handled';
    status('needsUser', cmp.name, L('Anmeldeseite – nichts geklickt', 'Sign-in page – nothing clicked'));
    toast({
      kind: 'warn',
      sticky: true,
      title: L('Die Seite will eine Anmeldung', 'The site wants you to sign in'),
      text: L('Vermutlich geht Ablehnen hier nur mit Konto. Geh zurück und wähle selbst.', 'Rejecting probably needs an account here. Go back and choose yourself.'),
      actions: [{ id: 'pause', label: L('Hier pausieren', 'Pause here'), secondary: true }],
    });
    return;
  }
  let plan;
  try {
    plan = makePlan(cmp, settings.mode);
  } catch (e) {
    console.warn('[Cookie Autopilot] makePlan', e);
    return finishFailed(cmp.name, L('Interner Fehler beim Analysieren des Banners.', 'Internal error while analysing the banner.'));
  }
  try {
    return await startPlan(cmp.name, plan);
  } catch (e) {
    console.warn('[Cookie Autopilot] startPlan', e);
    if (phase !== 'handled') finishFailed(cmp.name, L('Interner Fehler.', 'Internal error.'));
  }
}

// Gemeinsamer Ablauf: Grenze melden, oder Countdown → Ausführen / Abbrechen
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
      title: L('Bitte selbst entscheiden', 'Your call'),
      text: plan.reason,
      actions: [{ id: 'pause', label: L('Hier pausieren', 'Pause here'), secondary: true }],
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
    short: plan.short || (settings.mode === 'accept' ? L('Akzeptieren', 'Accept') : L('Ablehnen', 'Reject')),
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

  // abgebrochen
  phase = 'cancelled';
  if (cancelReason === 'disabled') return;
  const token = Math.random().toString(36).slice(2);
  pendingRun = { token, plan };
  status('cancelled', cmpName);
  toast({
    kind: 'info',
    title: L('Abgebrochen – Banner bleibt offen', 'Cancelled – banner stays open'),
    actions: [
      {
        id: `runNow:${token}`,
        label: settings.mode === 'accept' ? L('Doch akzeptieren', 'Accept anyway') : L('Doch ablehnen', 'Reject anyway'),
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
    if (ui.isOurs(e.target)) return; // Klick auf den Ring → bricht über den Ring selbst ab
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

function finishDone(cmpName, isCosmetic, { title, deferMs } = {}) {
  phase = 'handled';
  const clicks = clickLog.length
    ? `${L('Geklickt', 'Clicked')}: ${formatClicks(clickLog)}`
    : L('Über die Schnittstelle des Banners beantwortet (ohne sichtbaren Klick).', "Answered through the banner's interface (no visible click).");
  if (isCosmetic) {
    status('hidden', cmpName);
    toast({
      kind: 'info',
      title: L('Ausgeblendet, nicht beantwortet', 'Hidden, not answered'),
      actions: [{ id: 'report', label: L('Cookies', 'Cookies') }, { id: 'pause', label: L('Hier pausieren', 'Pause here'), secondary: true }],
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
        ? L('Akzeptiert', 'Accepted')
        : L('Abgelehnt', 'Rejected')),
    text: clickLog.length ? formatClicks(clickLog) : '',
    actions: [{ id: 'report', label: L('Cookies', 'Cookies') }, { id: 'pause', label: L('Hier pausieren', 'Pause here'), secondary: true }],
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
  const partial = clickLog.length ? ` ${L('Bisher geklickt', 'Clicked so far')}: ${formatClicks(clickLog)}.` : '';
  status('failed', cmpName, partial.trim());
  toast({
    kind: 'warn',
    title: L('Nicht beantwortet – bitte selbst wählen', 'Not answered – please choose yourself'),
    text: reason || L('Das Banner hat anders reagiert als erwartet.', 'The banner did not react as expected.'),
    actions: [{ id: 'report', label: L('Cookies', 'Cookies') }, { id: 'pause', label: L('Hier pausieren', 'Pause here'), secondary: true }],
  });
}

// ---------- Plan: was wird getan, worauf zeigt der Ring? ----------
function makePlan(cmp, mode) {
  const verb = mode === 'accept' ? L('Akzeptieren', 'Accept') : L('Ablehnen', 'Reject');

  // Unbekannte Banner, per Texterkennung gefunden: nur handeln, wenn es einen eindeutigen Knopf gibt
  if (cmp.name.startsWith('HEURISTIC')) {
    const buttons = cmp.popups?.[0]?.buttons || [];
    const want = mode === 'accept' ? 'accept' : 'reject';
    const btn = buttons.find((b) => b.regexClassification === want && b.element && isVisible(b.element) && !leadsToPayment(b.element));
    if (!btn && buttons.some((b) => b.regexClassification === want && b.element && leadsToPayment(b.element))) {
      return {
        blocked: true,
        reason: L(`Der einzige ${q(verb)}-Knopf führt zu einem Abo oder Login.`, `The only ${q(verb)} button leads to a subscription or login.`),
      };
    }
    if (!btn && mode === 'reject') {
      const wall = findPayWall(); // nur Zustimmen oder Abo – als ausdrückliche Wahl anbieten
      if (wall) return { ask: () => askAcceptOnly(PAYWALL, wall.accept, 'paywall') };
    }
    if (!btn) {
      return {
        blocked: true,
        reason:
          mode === 'accept'
            ? L('Kein eindeutiger „Akzeptieren“-Knopf erkannt.', 'No clear “Accept” button found.')
            : L(
                'Kein eindeutiger „Ablehnen“-Knopf erkannt (nur „OK“/„Akzeptieren“ oder Einstellungen).',
                'No clear “Reject” button found (only “OK”/“Accept” or settings).',
              ),
      };
    }
    return {
      target: btn.element,
      title: `${verb}: ${q(labelOf(btn.element))}`,
      run: () => heuristicClick(btn.element),
    };
  }

  // Sourcepoint-Einstellungsdialog mit „Zustimmen/Ablehnen“ je Zweck (typisch bei „Pay or Okay“, z. B. stern.de).
  // Der Dialog baut sich verzögert auf, deshalb entscheidet run() erst beim Ausführen.
  if (cmp.name === 'Sourcepoint-frame' && mode === 'reject' && location.pathname.endsWith('/privacy-manager/index.html')) {
    const save = firstVisible('.sp_choice_type_SAVE_AND_EXIT');
    return {
      target: save,
      title: L(
        `Ablehnen: optionale Zwecke ablehnen, dann ${q(save ? labelOf(save) : 'Speichern')}`,
        `Reject: reject optional purposes, then ${q(save ? labelOf(save) : 'Save')}`,
      ),
      run: async () => {
        if (await waitFor(() => document.querySelector('.pur-buttons-container'), 3000)) return spPurReject(SP_PAYWALL);
        // Manche Einstellungsdialoge (z. B. faz.net) bieten nur „Einverstanden“ – kein Ablehnen, kein Speichern.
        const canReject = firstVisible('.sp_choice_type_SAVE_AND_EXIT, .sp_choice_type_REJECT_ALL');
        const acceptAll = firstVisible('.sp_choice_type_ACCEPT_ALL');
        if (!canReject && acceptAll) return askAcceptOnly(SP_PAYWALL, acceptAll);
        return consent.receiveMessageCallback({ type: 'optOut' });
      },
    };
  }

  // Sourcepoint-Banner, das nur „Zustimmen“ anbietet – ohne Ablehnen und ohne Einstellungen
  // (z. B. golem.de: Ablehnen nur über ein Abo außerhalb des Banners). autoconsent würde ewig suchen.
  if (cmp.name === 'Sourcepoint-frame' && mode === 'reject' && !location.pathname.endsWith('/privacy-manager/index.html')) {
    const accept = firstVisible('.sp_choice_type_11');
    const other = firstVisible('.sp_choice_type_12, .sp_choice_type_13, [data-choice]:not([class*="sp_choice_type_"])');
    if (accept && !other) return { ask: () => askAcceptOnly(SP_PAYWALL, accept, 'banner') };
  }

  // Regel kann das Banner nur ausblenden
  if (cmp.isCosmetic) {
    if (mode === 'accept') {
      // z. B. BBC „Yes, I agree“: gibt es genau einen Zustimmen-Knopf, den klicken
      const t = predictTarget(cmp, 'accept');
      if (t && t.kind === 'accept' && !leadsToPayment(t.el)) {
        return { target: t.el, title: `${verb}: ${q(labelOf(t.el))}`, run: () => heuristicClick(t.el) };
      }
      return { blocked: true, reason: L('Für dieses Banner gibt es nur eine Ausblende-Regel, keine Zustimmung.', 'There is only a hide rule for this banner, no way to accept.') };
    }
    return {
      target: null,
      title: L('Banner ausblenden', 'Hide banner'),
      short: L('Ausblenden', 'Hide'),
      run: () => consent.receiveMessageCallback({ type: 'optOut' }),
    };
  }

  // Bekanntes Banner mit Regel
  const t = targetFromRule(cmp, mode) || predictTarget(cmp, mode);
  if (t && mode === 'reject' && leadsToPayment(t.el)) {
    const wall = findPayWall();
    if (wall) return { ask: () => askAcceptOnly(PAYWALL, wall.accept, 'paywall') };
    return { blocked: true, reason: L(`${q(labelOf(t.el))} führt zu Abo oder Login.`, `${q(labelOf(t.el))} leads to a subscription or sign-in.`) };
  }
  const run = () => consent.receiveMessageCallback({ type: mode === 'accept' ? 'optIn' : 'optOut' });
  if (t) {
    const label = labelOf(t.el);
    const title = t.kind === 'settings' ? `${verb} ${L('über', 'via')} ${q(label)}` : `${verb}: ${q(label)}`;
    return { target: t.el, title, run };
  }
  return {
    target: null,
    title: `${MODE_LABEL[mode]} · ${prettyCmp(cmp.name)}`,
    run,
  };
}

// Knöpfe wie „Ablehnen & abonnieren“ oder „Mit Contentpass einloggen“ klicken wir nie
// de/en/fr/it/es/pl: Abo, bezahlen, anmelden („płacić“ fehlt bewusst: „Nie chcę płacić“ heißt „will nicht zahlen“)
const PAYMENT_RE =
  /abonn|abbona|\babo\b|subscri|purchase|\bbuy\b|acheter|comprar|acquist|suscri|subskryp|abonament|contentpass|kaufen|bezahl|\bpay\b|\bpur\b|zapłac|płacę|einlogg|anmelden|login|log in|sign in|se connecter|connexion|inicia sesión|iniciar sesión|\baccedi\b|zaloguj/i;
function leadsToPayment(el) {
  return PAYMENT_RE.test(labelOf(el));
}

// ---------- Contentpass („Pay or Okay“, z. B. mtb-news.de, heise.de) ----------
// Ablehnen ist dort ohne Abo nicht möglich: „Alle ablehnen“ in den Einstellungen wird abgewiesen
// und das Banner kommt wieder. Also: im Modus „Alle akzeptieren“ einwilligen, sonst dich fragen.
const CONTENTPASS = 'contentpass';

async function watchContentpass() {
  const params = new URLSearchParams(location.search);
  if (isTop || !/^\/first-layer\/?$/.test(location.pathname) || !(params.has('planId') && params.has('propertyId'))) return;
  if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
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
    return startPlan(CONTENTPASS, { blocked: true, reason: L('Das Banner ist nach der Antwort wiedergekommen.', 'The banner came back after answering.') });
  }
  if (settings.mode === 'accept') {
    return startPlan(CONTENTPASS, {
      target: accept,
      title: `${L('Akzeptieren', 'Accept')}: ${q(labelOf(accept))}`,
      run: () => {
        send({ type: 'ccb:flowStart', cmp: CONTENTPASS, mode: settings.mode, timeoutMs: 8000, clicks: [] });
        return clickAndConfirm(accept, CONTENTPASS);
      },
    });
  }

  // „Nur Essenzielle“: nicht möglich ohne Abo → dir überlassen, mit Einwilligen als ausdrücklicher Option
  phase = 'cancelled';
  const token = Math.random().toString(36).slice(2);
  pendingRun = { token, plan: { run: () => clickAndConfirm(accept, CONTENTPASS, { title: L('Eingewilligt (Werbung & Tracking)', 'Consented (ads & tracking)') }) } };
  status('needsUser', CONTENTPASS, L('Ablehnen nur mit Abo möglich', 'Rejecting requires a subscription'));
  toast({
    kind: 'warn',
    sticky: true,
    title: ESSENTIAL_NEEDS_SUB(),
    text: L('Contentpass: ohne Abo nur mit Werbung und Tracking.', 'Contentpass: without a subscription only with ads and tracking.'),
    actions: [
      { id: `runNow:${token}`, label: L(`${q(labelOf(accept))} klicken`, `Click ${q(labelOf(accept))}`) },
      { id: 'pause', label: L('Hier pausieren', 'Pause here'), secondary: true },
    ],
  });
}

// ---------- Eigene „Pay or Okay“-Wände (z. B. kicker.de) ----------
// Manche Seiten zeigen statt des CMP-Banners eine eigene Wand: „Zustimmen & weiter“ oder Abo kaufen.
// autoconsent erkennt das CMP dahinter (z. B. Usercentrics), dessen Banner aber nie sichtbar wird.
// Wir suchen deshalb, solange nichts passiert ist, nach einem Overlay mit genau diesem Muster.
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

// Banner, dessen CMP autoconsent zwar erkennt, aber nie als „offen“ meldet (z. B. Didomi in eigener
// Oberfläche auf leboncoin.fr): genau ein passender Knopf in einem Overlay mit Cookie-Text
const CONSENT_TEXT = /cookie|traceur|tracker|tracking|consent|consenso|einwillig|zgod|partenaires|partners|partner/i;
function findConsentButton(want) {
  const hits = collectButtons([document.documentElement]).filter((b) => {
    if (b.kind !== want || leadsToPayment(b.el)) return false;
    const box = overlayOf(b.el);
    return box && CONSENT_TEXT.test(box.innerText || '');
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
    const inBox = buttons.filter((c) => box.contains(c.el));
    if (inBox.some((c) => c.kind === 'reject' && !leadsToPayment(c.el))) return null; // echtes Ablehnen vorhanden → nicht unser Fall
    if (!inBox.some((c) => leadsToPayment(c.el))) continue;
    if (!/werbung|tracking|cookie|daten|dati\b|datos|donn[ée]es|dane|advert|pubblicit|publicid|reklam|personali[sz]|consen|zustimm|zgod/i.test(box.innerText || '')) continue;
    return { box, accept: b.el };
  }
  return null;
}

async function watchPayWall() {
  if (!isTop) return;
  if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
  await settingsReady;
  // autoconsent zuerst die Chance geben; danach bis ~20 s nach dem Laden weiter schauen
  for (let i = 0; i < 16; i++) {
    await sleep(i === 0 ? 4000 : 1000);
    if (phase !== 'idle') return;
    let cfgEnabled = false;
    try {
      cfgEnabled = !!consent.config?.enabled; // false auf pausierten Seiten
    } catch {}
    if (!settings.enabled || !cfgEnabled) continue;
    const hit = findPayWall();
    if (!hit) {
      const btn = findConsentButton(settings.mode === 'accept' ? 'accept' : 'reject');
      if (!btn) continue;
      phase = 'counting';
      const verb = settings.mode === 'accept' ? L('Akzeptieren', 'Accept') : L('Ablehnen', 'Reject');
      return startPlan(consent.foundCmp?.name || 'HEURISTIC', { target: btn, title: `${verb}: ${q(labelOf(btn))}`, run: () => heuristicClick(btn) });
    }
    phase = 'counting';
    if (settings.mode === 'accept') {
      const accept = hit.accept;
      return startPlan(PAYWALL, {
        target: accept,
        title: `${L('Akzeptieren', 'Accept')}: ${q(labelOf(accept))}`,
        run: () => {
          send({ type: 'ccb:flowStart', cmp: PAYWALL, mode: settings.mode, timeoutMs: 8000, clicks: [] });
          return clickAndConfirm(accept, PAYWALL);
        },
      });
    }
    return askAcceptOnly(PAYWALL, hit.accept, 'paywall');
  }
}

// ---------- Sourcepoint „Pay or Okay“ ----------
// autoconsent lässt Sourcepoint-Banner mit Abo-Option bewusst aus. Gibt es dort „Einstellungen“,
// lehnen wir über den Einstellungsdialog alle optionalen Zwecke ab. Sonst: Nutzer entscheidet.
const SP_PAYWALL = 'Sourcepoint (Pay or Okay)';
const ESSENTIAL_NEEDS_SUB = () => L('Ganz ablehnen nur mit Abo', 'Full reject needs a subscription');

function firstVisible(sel) {
  return [...document.querySelectorAll(sel)].find(isVisible) || null;
}

async function watchSourcepointMessage() {
  if (isTop || location.pathname !== '/index.html' || !new URLSearchParams(location.search).has('message_id')) return;
  if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
  const ready = await waitFor(() => firstVisible('.sp_choice_type_11,.sp_choice_type_12,.sp_choice_type_13'), 15000);
  if (!ready || !document.querySelector('.sp_choice_type_9')) return; // normales Banner → autoconsent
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
  const manages = [...document.querySelectorAll('.sp_choice_type_12')].filter(isVisible);
  const manage = manages.find((b) => classifyButtonTextRegex(labelOf(b)) === 'settings') || manages[0] || null;
  const prior = await askConfirmed();
  let plan;
  if (prior.attempts > 0) {
    // Banner ist nach unserem Durchlauf wieder da → nicht im Kreis klicken
    plan = {
      blocked: true,
      reason: L(
        'Das Banner ist nach dem Speichern wiedergekommen – die Seite hat die Auswahl offenbar nicht angenommen.',
        'The banner came back after saving – the site apparently did not accept the choice.',
      ),
    };
  } else if (mode === 'accept') {
    plan = accept
      ? { target: accept, title: `${L('Akzeptieren', 'Accept')}: ${q(labelOf(accept))}`, run: () => clickAndFinish(accept) }
      : { blocked: true, reason: L('Kein „Zustimmen“-Knopf gefunden.', 'No “Accept” button found.') };
  } else if (reject) {
    plan = { target: reject, title: `${L('Ablehnen', 'Reject')}: ${q(labelOf(reject))}`, run: () => clickAndFinish(reject) };
  } else if (manage) {
    const label = labelOf(manage);
    plan = {
      target: manage,
      title: `${L('Ablehnen über', 'Reject via')} ${q(label)}`,
      run: () => {
        send({ type: 'ccb:flowStart', cmp: SP_PAYWALL, mode, timeoutMs: 15000, clicks: [label] });
        manage.click();
        phase = 'handled'; // weiter geht es im Einstellungs-iframe
      },
    };
  } else {
    plan = { blocked: true, reason: L('Nur „Zustimmen“ oder Abo, keine Einstellungen zum Ablehnen.', 'Only “Accept” or a subscription, no settings to reject.') };
  }
  return startPlan(SP_PAYWALL, plan);
}

// Klicken und Erfolg verzögert melden: Sourcepoint entfernt das iframe nach dem Klick (dann stirbt
// dieses Script). Bleibt der Knopf sichtbar, hat der Klick nicht gewirkt → Erfolg zurückziehen.
async function clickAndConfirm(el, cmpName, opts = {}) {
  el.click(); // noch im selben Task melden – das iframe verschwindet erst danach
  finishDone(cmpName, false, { ...opts, deferMs: 2500 });
  await sleep(1800);
  if (el.isConnected && isVisible(el)) {
    send({ type: 'ccb:cancelDeferred' });
    finishFailed(cmpName, opts.failReason || L(`${q(labelOf(el))} wurde geklickt, aber das Banner ist geblieben.`, `${q(labelOf(el))} was clicked, but the banner stayed.`));
  }
}

function clickAndFinish(el) {
  return clickAndConfirm(el, SP_PAYWALL);
}

// Einstellungsdialog mit „Zustimmen/Ablehnen“ je Zweck. Zwecke, die die Seite als
// „erforderlich für kostenfreie Nutzung“ markiert, stimmen wir NICHT eigenmächtig zu:
// ohne allowRequired fragen wir dich, mit allowRequired (dein Klick im Toast) nur diese.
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
  if (!save) return finishFailed(cmpName, L('Kein „Speichern“-Knopf gefunden.', 'No “Save” button found.'));
  const isLocked = () => save.disabled || save.getAttribute('aria-disabled') === 'true' || getComputedStyle(save).pointerEvents === 'none';

  // Manche Seiten (z. B. zeit.de) markieren Pflicht-Zwecke nicht, sperren aber „Speichern“, bis man
  // den Zwecken zustimmt, die sich nur zustimmen und nicht ablehnen lassen.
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
  if (stuck.length) return finishFailed(cmpName, `${L('Diese Zwecke ließen sich nicht abwählen', 'These purposes could not be deselected')}: ${stuck.join('; ')}.`);
  if (isLocked()) {
    return finishFailed(
      cmpName,
      L(
        `${q(labelOf(save))} bleibt gesperrt – die Seite verlangt offenbar weitere Einwilligungen.`,
        `${q(labelOf(save))} stays disabled – the site apparently requires further consent.`,
      ),
    );
  }
  const n = required.length + implied.length;
  return clickAndConfirm(save, cmpName, {
    title: n ? L(`Nur ${n} verlangten Zwecken zugestimmt, Rest abgelehnt`, `Consented only to ${n} required purposes, rejected the rest`) : undefined,
    failReason: L(
      `${q(labelOf(save))} wurde geklickt, aber der Dialog ist geblieben (z. B. weil Pflicht-Zwecke fehlen).`,
      `${q(labelOf(save))} was clicked, but the dialog stayed (e.g. because required purposes are missing).`,
    ),
  });
}

// Einstellungsdialog ohne Ablehnen/Speichern: nichts raten, nur „Einverstanden“ als deinen Klick anbieten
function askAcceptOnly(cmpName, accept, where = 'settings') {
  phase = 'cancelled';
  const token = Math.random().toString(36).slice(2);
  pendingRun = {
    token,
    plan: { keepLog: true, run: () => clickAndConfirm(accept, cmpName, { title: L('Eingewilligt (Werbung & Tracking)', 'Consented (ads & tracking)') }) },
  };
  const banner = where === 'banner';
  const paywall = where === 'paywall';
  status(
    'needsUser',
    cmpName,
    paywall
      ? L('Ablehnen nur mit Abo möglich', 'Rejecting requires a subscription')
      : banner
        ? L('Banner bietet kein Ablehnen', 'Banner offers no way to reject')
        : L('Einstellungen bieten kein Ablehnen', 'Settings offer no way to reject'),
  );
  toast({
    kind: 'warn',
    sticky: true,
    title: banner ? L('Ablehnen geht hier nicht', 'No way to reject here') : ESSENTIAL_NEEDS_SUB(),
    text: paywall
      ? L(`Nur ${q(labelOf(accept))} oder ein Abo.`, `Only ${q(labelOf(accept))} or a subscription.`)
      : banner
        ? L(`Das Banner bietet nur ${q(labelOf(accept))}, kein Ablehnen und keine Einstellungen.`, `The banner only offers ${q(labelOf(accept))}, no reject and no settings.`)
        : L(`Die Einstellungen bieten nur ${q(labelOf(accept))}, kein Ablehnen.`, `The settings only offer ${q(labelOf(accept))}, no way to reject.`),
    actions: [
      { id: `runNow:${token}`, label: L(`${q(labelOf(accept))} klicken`, `Click ${q(labelOf(accept))}`) },
      { id: 'pause', label: L('Hier pausieren', 'Pause here'), secondary: true },
    ],
  });
}

// lockedSave gesetzt = Zwecke nicht markiert, sondern daraus geschlossen, dass Speichern gesperrt ist
function askForRequired(cmpName, names, lockedSave) {
  phase = 'cancelled';
  const token = Math.random().toString(36).slice(2);
  pendingRun = { token, plan: { keepLog: true, run: () => spPurReject(cmpName, { allowRequired: true }) } };
  const list = names.map((n) => `• ${n}`).join('\n');
  status('needsUser', cmpName, L(`Kostenlos nur mit Einwilligung in ${names.length} Zwecke`, `Free access only with consent to ${names.length} purposes`));
  toast({
    kind: 'warn',
    sticky: true,
    title: ESSENTIAL_NEEDS_SUB(),
    text: lockedSave
      ? L(
          `Rest abgelehnt. ${q(lockedSave)} bleibt gesperrt, bis du diesen zustimmst:\n${list}`,
          `Rest rejected. ${q(lockedSave)} stays disabled until you accept:\n${list}`,
        )
      : L(`Kostenlos nur mit Zustimmung zu:\n${list}`, `Free access only if you accept:\n${list}`),
    actions: [
      { id: `runNow:${token}`, label: L(`Diesen ${names.length} zustimmen`, `Accept these ${names.length}`) },
      { id: 'pause', label: L('Hier pausieren', 'Pause here'), secondary: true },
    ],
  });
}

async function heuristicClick(el) {
  const cmpName = consent.foundCmp?.name || 'HEURISTIC';
  // Führt der Klick auf eine eigene Einstellungsseite (z. B. kleinanzeigen.de/gdpr), dort weitermachen
  if (settings.mode === 'reject') rememberContinuation(cmpName, labelOf(el));
  el.click();
  await sleep(1200);
  forgetContinuation();
  // „Ablehnen“ öffnet eine zweite Ebene „zahlen oder doch zustimmen“ (z. B. wp.pl)
  const wall = settings.mode === 'reject' && findPayWall();
  if (wall) return askAcceptOnly(PAYWALL, wall.accept, 'paywall');
  if (!el.isConnected || !isVisible(el)) finishDone(cmpName, false);
  else finishFailed(cmpName);
}

// ---------- Weiter nach Seitenwechsel ----------
// Manche Banner haben statt „Ablehnen“ einen Knopf wie „ablehnen, ändern oder widerrufen“, der auf eine
// eigene Einstellungsseite führt. Dort steht dann „Alle ablehnen und fortfahren“. Der Countdown ist
// schon gelaufen, also klicken wir dort ohne neuen Countdown – aber nur einen eindeutigen Ablehnen-Knopf.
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
  if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
  await settingsReady;
  if (!settings.enabled || settings.mode !== 'reject') return;
  const pick = await pollFor(() => {
    if (phase !== 'idle') return 'busy';
    const rejects = collectButtons([document.documentElement]).filter((c) => c.kind === 'reject' && !leadsToPayment(c.el));
    if (!rejects.length) return null;
    // „Alle ablehnen …“ vor anderen Ablehnen-Knöpfen; mehrere verschiedene ohne „alle“ → nicht raten
    const all = rejects.filter((c) => /\balle|\ball\b/i.test(labelOf(c.el)));
    const texts = new Set((all.length ? all : rejects).map((c) => labelOf(c.el).toLowerCase()));
    return texts.size === 1 ? (all.length ? all : rejects)[0].el : 'ambiguous';
  }, 8000, 300);
  if (!pick || pick === 'busy') return;
  if (pick === 'ambiguous') {
    phase = 'handled';
    status('needsUser', cont.cmpName, L('Einstellungsseite: kein eindeutiger Ablehnen-Knopf', 'Settings page: no clear reject button'));
    return toast({
      kind: 'warn',
      title: L('Bitte selbst entscheiden', 'Your call'),
      text: L('Mehrere Ablehnen-Knöpfe auf der Einstellungsseite.', 'Several reject buttons on the settings page.'),
      actions: [{ id: 'pause', label: L('Hier pausieren', 'Pause here'), secondary: true }],
    });
  }
  // Die Seite muss ihre Knöpfe erst verdrahten (Hydration), sonst verpufft der Klick
  if (document.readyState !== 'complete') await new Promise((r) => window.addEventListener('load', r, { once: true }));
  await sleep(800);
  if (phase !== 'idle' || !pick.isConnected) return;
  phase = 'running';
  clickLog = [cont.label];
  pick.click();
  finishDone(cont.cmpName, false, { deferMs: 3000 }); // die Seite lädt meist sofort neu
  await sleep(1500);
  if (pick.isConnected && isVisible(pick)) {
    send({ type: 'ccb:cancelDeferred' });
    finishFailed(cont.cmpName);
  }
}

// Sagt nur dann einen Knopf voraus, wenn er eindeutig passt – sonst Pille statt Ring
// Welchen Knopf klickt die Regel als Erstes? Folgt den Schritten der Regel (inkl. „if“), so wie
// autoconsent sie gleich ausführt. Findet auch Knöpfe im Shadow DOM (Selektor-Ketten).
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
        if (cond === null) return false; // Bedingung, die wir nicht vorhersagen können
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

// chrome.dom.openOrClosedShadowRoot wirft bei SVG- und anderen Nicht-HTML-Elementen
function shadowOf(el) {
  if (el.shadowRoot) return el.shadowRoot;
  if (!(el instanceof HTMLElement)) return null;
  try {
    return chrome.dom?.openOrClosedShadowRoot?.(el) || null;
  } catch {
    return null;
  }
}

// autoconsents Texterkennung kennt viele it/es/pl-Knöpfe nicht („Accetta e continua“, „Acepto“, „Rifiuta“)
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

function inOverlay(el) {
  let n = el;
  while (n && n !== document.documentElement) {
    if (n.nodeType === 1) {
      if (n.tagName === 'DIALOG' || n.getAttribute('aria-modal') === 'true' || /dialog/.test(n.getAttribute('role') || '')) return true;
      const pos = getComputedStyle(n).position;
      if (pos === 'fixed' || pos === 'sticky') return true;
    }
    n = n.parentNode || n.host; // durch Shadow-Roots nach oben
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

// ---------- UI-Nachrichten ----------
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

// Countdown läuft in einem iframe: Esc/Klick im Hauptframe bricht trotzdem ab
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
  if (t.quiet && !settings.toasts) return; // Erfolgsmeldungen lassen sich abschalten, Warnungen nicht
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

// ---------- Helfer ----------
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
