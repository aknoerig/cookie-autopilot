import { i18n, LOCALE, localizePage } from './i18n.js';
import { getSettings, updateSettings, siteOf, isPaused, prettyCmp } from './shared.js';

const $ = (id) => document.getElementById(id);

localizePage();

const STATUS_TEXT = {
  counting: (s) => i18n('countdownRunning', [s.cmpLabel]),
  done: (s) =>
    `✓ ${s.mode === 'accept' ? i18n('accepted') : i18n('rejected')} · ${s.cmpLabel}${s.detail ? ` · ${s.detail}` : ''}`,
  hidden: (s) => `${i18n('hiddenNotAnswered')} · ${s.cmpLabel}`,
  failed: (s) => `${i18n('didNotWork')} · ${s.cmpLabel}. ${i18n('pleaseChooseYourself')}${s.detail ? ` ${s.detail}` : ''}`,
  needsUser: (s) => `${i18n('yourCall')} · ${s.cmpLabel}: ${s.detail || ''}`,
  cancelled: (s) => `${i18n('cancelledByYou')} · ${s.cmpLabel}`,
  paused: () => i18n('pausedBannersAreLeftAlone'),
};
const fmtSec = (v) => (v ? `${(v / 1000).toLocaleString(LOCALE)} s` : i18n('off'));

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
    el.textContent = st && STATUS_TEXT[st.state] ? STATUS_TEXT[st.state]({ ...st, cmpLabel: st.cmpLabel || prettyCmp(st.cmp) }) : i18n('noCookieBannerAnswered');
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
      b.textContent = i18n('reEnable');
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
      if (!r || r.error) return ($('cookie-summary').textContent = i18n('noCookiesToAnalyse'));
      const s = r.summary;
      const parts = [i18n('countCookies', [s.total])];
      if (s.advertising || s.analytics) parts.push(i18n('countKnownTrackers', [s.advertising + s.analytics]));
      if (r.beforeAt) parts.push(i18n('countNewSinceAnswer', [s.changed]));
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
