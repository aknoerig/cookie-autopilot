import { L } from './i18n.js';
// Gemeinsame Einstellungen und Hilfsfunktionen
export const DEFAULT_SETTINGS = {
  enabled: true,
  mode: 'reject', // 'reject' = nur Essenzielle, 'accept' = alle akzeptieren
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
  reject: L('Nur Essenzielle', 'Essential only'),
  accept: L('Alle akzeptieren', 'Accept all'),
};

// Lesbarer Name für eine erkannte Banner-Regel
export function prettyCmp(name) {
  if (!name) return L('Cookie-Banner', 'Cookie banner');
  if (name.startsWith('HEURISTIC')) return L('Banner ohne bekannte Regel (Texterkennung)', 'Banner without a known rule (text detection)');
  if (name === 'Sourcepoint-frame') return 'Sourcepoint';
  if (name === 'contentpass') return 'Contentpass (Pay or Okay)';
  if (name === 'epaas') return 'ePaaS';
  return name;
}
