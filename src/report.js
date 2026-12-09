import { L, LOCALE, localizePage } from './i18n.js';
import { prettyCmp } from './shared.js';

const $ = (id) => document.getElementById(id);
const tabId = Number(new URLSearchParams(location.search).get('tab'));

// Kurzbezeichnungen der TCF-Zwecke (IAB TCF v2.2)
localizePage();

const PURPOSES = {
  1: L('Informationen auf dem Gerät speichern/abrufen', 'Store and/or access information on a device'),
  2: L('Einfache Werbung', 'Use limited data to select advertising'),
  3: L('Profile für personalisierte Werbung', 'Create profiles for personalised advertising'),
  4: L('Personalisierte Werbung anzeigen', 'Use profiles to select personalised advertising'),
  5: L('Profile für personalisierte Inhalte', 'Create profiles to personalise content'),
  6: L('Personalisierte Inhalte anzeigen', 'Use profiles to select personalised content'),
  7: L('Werbe-Leistung messen', 'Measure advertising performance'),
  8: L('Inhalte-Leistung messen', 'Measure content performance'),
  9: L('Zielgruppen-Statistik', 'Understand audiences through statistics'),
  10: L('Produkte entwickeln und verbessern', 'Develop and improve services'),
  11: L('Begrenzte Daten für Inhalte', 'Use limited data to select content'),
};

// Interne Werte (auch CSS-Klassen) → Anzeige
const CATEGORY = { Einwilligung: L('Einwilligung', 'Consent'), Analyse: L('Analyse', 'Analytics'), Werbung: L('Werbung', 'Advertising') };
const CHANGE = { neu: L('neu', 'new'), geändert: L('geändert', 'changed') };

const STATUS_TEXT = {
  done: (s) =>
    `${s.mode === 'accept' ? L('Akzeptiert', 'Accepted') : L('Abgelehnt (nur Essenzielle)', 'Rejected (essential only)')} · ${s.cmpLabel || prettyCmp(s.cmp)}`,
  hidden: (s) => `${L('Ausgeblendet, nicht beantwortet', 'Hidden, not answered')} · ${s.cmpLabel || prettyCmp(s.cmp)}`,
  failed: (s) => `${L('Antwort fehlgeschlagen', 'Answer failed')} · ${s.cmpLabel || prettyCmp(s.cmp)}`,
  needsUser: (s) => `${L('Dir überlassen', 'Left to you')} · ${s.cmpLabel || prettyCmp(s.cmp)}`,
  cancelled: (s) => `${L('Von dir abgebrochen', 'Cancelled by you')} · ${s.cmpLabel || prettyCmp(s.cmp)}`,
  counting: () => L('Countdown lief noch', 'Countdown was still running'),
  paused: () => L('Plugin auf dieser Seite pausiert', 'Plugin paused on this site'),
};

function fmtExpiry(sec) {
  if (sec === null) return L('Sitzungsende', 'end of session');
  if (sec <= 0) return L('abgelaufen', 'expired');
  const h = sec / 3600;
  if (h < 1) return `in ${Math.max(1, Math.round(sec / 60))} ${L('Min.', 'min')}`;
  if (h < 48) return `in ${Math.round(h)} ${L('Std.', 'h')}`;
  const d = h / 24;
  if (d < 60) return `in ${Math.round(d)} ${L('Tagen', 'days')}`;
  const m = d / 30.4;
  if (m < 24) return `in ${Math.round(m)} ${L('Monaten', 'months')}`;
  return `in ${Math.round(d / 365)} ${L('Jahren', 'years')}`;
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
    $('error').textContent = report?.error || L('Der Tab ist nicht mehr offen.', 'The tab is no longer open.');
    return;
  }
  $('error').hidden = true;
  $('site').textContent = report.topSite;
  document.title = `${L('Cookie-Bericht', 'Cookie report')} – ${report.topSite}`;
  $('meta').textContent =
    `${L('Stand', 'As of')} ${new Date().toLocaleTimeString(LOCALE)}` +
    (report.beforeAt
      ? ` · ${L('Vergleich mit dem Zustand vor deiner Antwort', 'compared with the state before your answer')} (${new Date(report.beforeAt).toLocaleTimeString(LOCALE)})`
      : ` · ${L('kein Vorher-Zustand (das Plugin hat auf dieser Seite nichts geklickt)', 'no before state (the plugin clicked nothing on this site)')}`);

  const s = report.summary;
  const st = report.status;
  const cards = $('cards');
  cards.replaceChildren(
    card(
      st && STATUS_TEXT[st.state] ? STATUS_TEXT[st.state](st) : L('Kein Banner beantwortet', 'No banner answered'),
      L('Was das Plugin getan hat', 'What the plugin did'),
      'status',
    ),
    card(s.total, L(`Cookies gesamt (${s.firstParty} eigene, ${s.thirdParty} Drittanbieter)`, `cookies in total (${s.firstParty} first party, ${s.thirdParty} third party)`)),
    card(report.beforeAt ? s.changed : '–', L('neu/geändert seit deiner Antwort', 'new/changed since your answer'), s.changed ? 'warn' : ''),
    card(s.advertising, L('bekannte Werbe-Cookies', 'known advertising cookies'), s.advertising ? 'warn' : ''),
    card(s.analytics, L('bekannte Analyse-Cookies', 'known analytics cookies'), s.analytics ? 'warn' : ''),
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
    (nCons === 0 ? L('Keine Einwilligung in Zwecke', 'No consent to any purpose') : L(`Einwilligung in ${nCons} von 11 Zwecken`, `Consent to ${nCons} of 11 purposes`)) +
    ` · ${tcf.vendorConsents} ${L('Anbieter mit Einwilligung', 'vendors with consent')}` +
    ` · ${tcf.vendorLI} ${L('Anbieter berufen sich auf „berechtigtes Interesse“', 'vendors rely on “legitimate interest”')}`;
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
    v.textContent = c ? L('eingewilligt', 'consented') : li ? L('berechtigtes Interesse', 'legitimate interest') : L('nein', 'no');
    row.append(n, v);
    grid.appendChild(row);
  }
  box.appendChild(grid);
  if (tcf.eventStatus === 'cmpuishown') {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = L(
      'Hinweis: Das Banner ist laut Signal noch offen, die Auswahl ist also noch nicht gespeichert.',
      'Note: according to the signal the banner is still open, so the choice has not been saved yet.',
    );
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
    const group = r.firstParty ? `${L('Diese Seite', 'This site')} (${report.topSite})` : `${L('Drittanbieter', 'Third party')}: ${r.site}`;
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
    cells[5].textContent = [r.secure && 'Secure', r.httpOnly && 'HttpOnly', r.sameSite && r.sameSite !== 'unspecified' && `SameSite=${r.sameSite}`, r.partitioned && L('partitioniert', 'partitioned')].filter(Boolean).join(' · ');
    tr.append(...cells);
    tbody.appendChild(tr);
  }
  if (!tbody.children.length) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td colspan="6" class="muted">${L('Keine Cookies für diese Auswahl.', 'No cookies for this selection.')}</td>`;
    tbody.appendChild(tr);
  }
}

$('refresh').onclick = load;
$('only-changed').onchange = renderRows;
$('only-third').onchange = renderRows;
load();
