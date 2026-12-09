import { i18n } from './i18n.js';
// Shared settings and helpers
export const DEFAULT_SETTINGS = {
  enabled: true,
  mode: 'reject', // 'reject' = essential only, 'accept' = accept all
  countdownMs: 2000,
  toasts: true,
  pausedSites: [],
};

export async function getSettings() {
  const { settings } = await chrome.storage.sync.get('settings');
  return { ...DEFAULT_SETTINGS, ...(settings || {}) };
}

export async function updateSettings(patch) {
  const next = { ...(await getSettings()), ...patch };
  await chrome.storage.sync.set({ settings: next });
  return next;
}

export function siteOf(url) {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return null;
    return u.hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

export function isPaused(settings, site) {
  if (!site) return false;
  return settings.pausedSites.some((p) => site === p || site.endsWith('.' + p));
}

export const MODE_LABEL = {
  reject: i18n('essentialOnly'),
  accept: i18n('acceptAll'),
};

// Readable name for a detected banner rule
export function prettyCmp(name) {
  if (!name) return i18n('cookieBanner');
  if (name.startsWith('HEURISTIC')) return i18n('bannerWithoutAKnownRule');
  if (name === 'Sourcepoint-frame') return 'Sourcepoint';
  if (name === 'contentpass') return 'Contentpass (Pay or Okay)';
  if (name === 'epaas') return 'ePaaS';
  return name;
}
