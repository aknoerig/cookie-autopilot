import { i18n, LOCALE, localizePage } from './i18n.js';
import { prettyCmp } from './shared.js';

const $ = (id) => document.getElementById(id);
const tabId = Number(new URLSearchParams(location.search).get('tab'));

// Short names of the TCF purposes (IAB TCF v2.2)
localizePage();

const PURPOSES = {
  1: i18n('tcfPurpose1'),
  2: i18n('tcfPurpose2'),
  3: i18n('tcfPurpose3'),
  4: i18n('tcfPurpose4'),
  5: i18n('tcfPurpose5'),
  6: i18n('tcfPurpose6'),
  7: i18n('tcfPurpose7'),
  8: i18n('tcfPurpose8'),
  9: i18n('tcfPurpose9'),
  10: i18n('tcfPurpose10'),
  11: i18n('tcfPurpose11'),
};

// Internal values (also CSS classes) → display text
const CATEGORY = { Einwilligung: i18n('consent'), Analyse: i18n('analytics'), Werbung: i18n('advertising') };
const CHANGE = { new: i18n('new'), changed: i18n('changed') };

const STATUS_TEXT = {
  done: (s) =>
    `${s.mode === 'accept' ? i18n('accepted') : i18n('rejectedEssentialOnly')} · ${s.cmpLabel || prettyCmp(s.cmp)}`,
  hidden: (s) => `${i18n('hiddenNotAnswered')} · ${s.cmpLabel || prettyCmp(s.cmp)}`,
  failed: (s) => `${i18n('answerFailed')} · ${s.cmpLabel || prettyCmp(s.cmp)}`,
  needsUser: (s) => `${i18n('leftToYou')} · ${s.cmpLabel || prettyCmp(s.cmp)}`,
  cancelled: (s) => `${i18n('cancelledByYou')} · ${s.cmpLabel || prettyCmp(s.cmp)}`,
  counting: () => i18n('countdownWasStillRunning'),
  paused: () => i18n('pluginPausedOnThisSite'),
};

function fmtExpiry(sec) {
  if (sec === null) return i18n('endOfSession');
  if (sec <= 0) return i18n('expired');
  const h = sec / 3600;
  if (h < 1) return i18n('expiresInMinutes', [Math.max(1, Math.round(sec / 60))]);
  if (h < 48) return i18n('expiresInHours', [Math.round(h)]);
  const d = h / 24;
  if (d < 60) return i18n('expiresInDays', [Math.round(d)]);
  const m = d / 30.4;
  if (m < 24) return i18n('expiresInMonths', [Math.round(m)]);
  return i18n('expiresInYears', [Math.round(d / 365)]);
}

function card(n, label, cls = '') {
  const el = document.createElement('div');
  el.className = `card ${cls}`;
  el.innerHTML = '<div class="n"></div><div class="l"></div>';
  el.querySelector('.n').textContent = n;
  el.querySelector('.l').textContent = label;
  return el;
}

let report = null;

async function load() {
  $('refresh').disabled = true;
  report = await chrome.runtime.sendMessage({ type: 'ccb:getReport', tabId });
  $('refresh').disabled = false;
  if (!report || report.error) {
    $('error').hidden = false;
    $('error').textContent = report?.error || i18n('theTabIsNoLonger');
    return;
  }
  $('error').hidden = true;
  $('site').textContent = report.topSite;
  document.title = `${i18n('cookieReport')} – ${report.topSite}`;
  $('meta').textContent =
    `${i18n('asOf')} ${new Date().toLocaleTimeString(LOCALE)}` +
    (report.beforeAt
      ? ` · ${i18n('comparedWithTheStateBefore')} (${new Date(report.beforeAt).toLocaleTimeString(LOCALE)})`
      : ` · ${i18n('noBeforeStateThePlugin')}`);

  const s = report.summary;
  const st = report.status;
  const cards = $('cards');
  cards.replaceChildren(
    card(
      st && STATUS_TEXT[st.state] ? STATUS_TEXT[st.state](st) : i18n('noBannerAnswered'),
      i18n('whatThePluginDid'),
      'status',
    ),
    card(s.total, i18n('cookiesInTotalFirstParty', [s.firstParty, s.thirdParty])),
    card(report.beforeAt ? s.changed : '–', i18n('newChangedSinceYourAnswer'), s.changed ? 'warn' : ''),
    card(s.advertising, i18n('knownAdvertisingCookies'), s.advertising ? 'warn' : ''),
    card(s.analytics, i18n('knownAnalyticsCookies'), s.analytics ? 'warn' : ''),
  );

  renderTcf(report.tcf);
  renderRows();
}

function renderTcf(tcf) {
  $('tcf-box').hidden = !tcf;
  $('no-tcf').hidden = !!tcf;
  if (!tcf) return;
  const box = $('tcf');
  box.replaceChildren();
  const summary = document.createElement('p');
  const nCons = tcf.purposeConsents.length;
  summary.innerHTML = `<b></b>`;
  summary.querySelector('b').textContent =
    (nCons === 0 ? i18n('noConsentToAnyPurpose') : i18n('consentToOf11Purposes', [nCons])) +
    ' · ' + i18n('countVendorsWithConsent', [tcf.vendorConsents]) +
    ' · ' + i18n('countVendorsLegitimateInterest', [tcf.vendorLI]);
  box.appendChild(summary);
  const grid = document.createElement('div');
  grid.className = 'tcf-grid';
  for (const [id, name] of Object.entries(PURPOSES)) {
    const row = document.createElement('div');
    const n = document.createElement('span');
    n.textContent = `${id}. ${name}`;
    const v = document.createElement('span');
    const c = tcf.purposeConsents.includes(Number(id));
    const li = tcf.purposeLI.includes(Number(id));
    v.className = c ? 'yes' : li ? 'li' : 'no';
    v.textContent = c ? i18n('consented') : li ? i18n('legitimateInterest') : i18n('no');
    row.append(n, v);
    grid.appendChild(row);
  }
  box.appendChild(grid);
  if (tcf.eventStatus === 'cmpuishown') {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = i18n('noteAccordingToTheSignal');
    box.appendChild(p);
  }
}

function renderRows() {
  const onlyChanged = $('only-changed').checked;
  const onlyThird = $('only-third').checked;
  const tbody = $('rows');
  tbody.replaceChildren();
  let lastGroup = null;
  for (const r of report.rows) {
    if (onlyChanged && !r.change) continue;
    if (onlyThird && r.firstParty) continue;
    const group = r.firstParty ? `${i18n('thisSite')} (${report.topSite})` : `${i18n('thirdParty')}: ${r.site}`;
    if (group !== lastGroup) {
      const g = document.createElement('tr');
      g.className = 'group';
      g.innerHTML = '<td colspan="6"></td>';
      g.firstChild.textContent = group;
      tbody.appendChild(g);
      lastGroup = group;
    }
    const tr = document.createElement('tr');
    const cells = Array.from({ length: 6 }, () => document.createElement('td'));
    cells[0].className = 'name';
    cells[0].textContent = r.name;
    if (r.change) {
      const b = document.createElement('span');
      b.className = `badge ${r.change}`;
      b.textContent = CHANGE[r.change] || r.change;
      cells[0].appendChild(b);
    }
    cells[1].textContent = r.domain;
    if (r.category) {
      const c = document.createElement('span');
      c.className = `cat ${r.category}`;
      c.textContent = CATEGORY[r.category] || r.category;
      cells[2].append(c, document.createTextNode(r.knownAs));
    } else {
      cells[2].textContent = '–';
    }
    cells[3].textContent = fmtExpiry(r.expiresIn);
    if (r.expires) cells[3].title = new Date(r.expires * 1000).toLocaleString(LOCALE);
    cells[4].textContent = `${r.size} B`;
    cells[5].className = 'flags';
    cells[5].textContent = [r.secure && 'Secure', r.httpOnly && 'HttpOnly', r.sameSite && r.sameSite !== 'unspecified' && `SameSite=${r.sameSite}`, r.partitioned && i18n('partitioned')].filter(Boolean).join(' · ');
    tr.append(...cells);
    tbody.appendChild(tr);
  }
  if (!tbody.children.length) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td colspan="6" class="muted">${i18n('noCookiesForThisSelection')}</td>`;
    tbody.appendChild(tr);
  }
}

$('refresh').onclick = load;
$('only-changed').onchange = renderRows;
$('only-third').onchange = renderRows;
load();
