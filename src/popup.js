import { L, LOCALE, localizePage } from './i18n.js';
import { getSettings, updateSettings, siteOf, isPaused, prettyCmp } from './shared.js';

const $ = (id) => document.getElementById(id);

localizePage();

const STATUS_TEXT = {
  counting: (s) => L(`Countdown läuft (${s.cmpLabel}).`, `Countdown running (${s.cmpLabel}).`),
  done: (s) =>
    `✓ ${s.mode === 'accept' ? L('Akzeptiert', 'Accepted') : L('Abgelehnt', 'Rejected')} · ${s.cmpLabel}${s.detail ? ` · ${s.detail}` : ''}`,
  hidden: (s) => `${L('Ausgeblendet, nicht beantwortet', 'Hidden, not answered')} · ${s.cmpLabel}`,
  failed: (s) => `${L('Nicht geklappt', 'Did not work')} · ${s.cmpLabel}. ${L('Bitte selbst wählen.', 'Please choose yourself.')}${s.detail ? ` ${s.detail}` : ''}`,
  needsUser: (s) => `${L('Bitte selbst entscheiden', 'Your call')} · ${s.cmpLabel}: ${s.detail || ''}`,
  cancelled: (s) => `${L('Von dir abgebrochen', 'Cancelled by you')} · ${s.cmpLabel}`,
  paused: () => L('Pausiert – Banner bleiben hier unberührt.', 'Paused – banners are left alone here.'),
};
const fmtSec = (v) => (v ? `${(v / 1000).toLocaleString(LOCALE)} s` : L('aus', 'off'));

async function render() {
  const s = await getSettings();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const site = tab?.url ? siteOf(tab.url) : null;

  $('enabled').checked = s.enabled;
  document.body.classList.toggle('off', !s.enabled);
  $('off-note').hidden = s.enabled;
  document.querySelectorAll('input[name="mode"]').forEach((r) => (r.checked = r.value === s.mode));
  $('countdown').value = s.countdownMs;
  $('cd-out').textContent = fmtSec(s.countdownMs);
  $('toasts').checked = s.toasts;

  if (site) {
    $('site').textContent = site;
    $('site-active').checked = !isPaused(s, site);
    const key = `tab-${tab.id}`;
    const st = (await chrome.storage.session.get(key))[key];
    const el = $('tab-status');
    el.className = `status ${st?.state || ''}`;
    el.textContent = st && STATUS_TEXT[st.state] ? STATUS_TEXT[st.state]({ ...st, cmpLabel: st.cmpLabel || prettyCmp(st.cmp) }) : L('Kein Cookie-Banner beantwortet.', 'No cookie banner answered.');
  } else {
    $('site-box').hidden = true;
  }

  $('paused-box').hidden = s.pausedSites.length === 0;
  const ul = $('paused');
  ul.replaceChildren(
    ...s.pausedSites.map((p) => {
      const li = document.createElement('li');
      li.textContent = p;
      const b = document.createElement('button');
      b.textContent = L('Wieder aktivieren', 'Re-enable');
      b.onclick = async () => {
        const cur = await getSettings();
        await updateSettings({ pausedSites: cur.pausedSites.filter((x) => x !== p) });
        if (p === site) $('reload-hint').hidden = false;
        render();
      };
      li.appendChild(b);
      return li;
    }),
  );

  $('version').textContent = chrome.runtime.getManifest().version_name || chrome.runtime.getManifest().version;
  return { tab, site };
}

(async () => {
  const { tab, site } = await render();

  $('enabled').onchange = async (e) => {
    await updateSettings({ enabled: e.target.checked });
    render();
  };
  document.querySelectorAll('input[name="mode"]').forEach((r) =>
    r.addEventListener('change', async () => {
      await updateSettings({ mode: r.value });
      render();
    }),
  );
  $('countdown').oninput = (e) => {
    const v = Number(e.target.value);
    $('cd-out').textContent = fmtSec(v);
  };
  $('countdown').onchange = (e) => updateSettings({ countdownMs: Number(e.target.value) });
  $('toasts').onchange = (e) => updateSettings({ toasts: e.target.checked });
  $('site-active').onchange = async (e) => {
    const cur = await getSettings();
    const paused = new Set(cur.pausedSites);
    if (e.target.checked) paused.delete(site);
    else paused.add(site);
    await updateSettings({ pausedSites: [...paused] });
    $('reload-hint').hidden = false;
    render();
  };
  if (site && tab) {
    chrome.runtime.sendMessage({ type: 'ccb:getReport', tabId: tab.id }).then((r) => {
      if (!r || r.error) return ($('cookie-summary').textContent = L('Keine Cookies auswertbar.', 'No cookies to analyse.'));
      const s = r.summary;
      const parts = [`${s.total} Cookies`];
      if (s.advertising || s.analytics) parts.push(`${s.advertising + s.analytics} ${L('bekannte Tracker', 'known trackers')}`);
      if (r.beforeAt) parts.push(`${s.changed} ${L('neu seit Antwort', 'new since answer')}`);
      $('cookie-summary').textContent = parts.join(' · ');
    });
    $('open-report').onclick = () => {
      chrome.tabs.create({ url: chrome.runtime.getURL(`report.html?tab=${tab.id}`), index: tab.index + 1 });
      window.close();
    };
  }
  $('reload').onclick = (e) => {
    e.preventDefault();
    chrome.tabs.reload(tab.id);
    window.close();
  };
})();
