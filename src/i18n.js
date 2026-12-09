// Sprache der Oberfläche: Deutsch, wenn Chrome auf Deutsch eingestellt ist, sonst Englisch.
// Maßgeblich ist die bevorzugte Sprache aus den Chrome-Einstellungen (chrome://settings/languages),
// ersatzweise die Sprache der Chrome-Oberfläche.
const ui = (() => {
  try {
    if (navigator.language) return navigator.language;
  } catch {}
  try {
    return chrome.i18n.getUILanguage();
  } catch {
    return 'en';
  }
})().toLowerCase();

export const LANG = ui.startsWith('de') ? 'de' : 'en';
export const LOCALE = LANG === 'de' ? 'de-DE' : ui;

// L('Deutsch', 'English')
export const L = (de, en) => (LANG === 'de' ? de : en);

// Knopf-Beschriftung in Anführungszeichen
export const q = (s) => (LANG === 'de' ? `„${s}“` : `“${s}”`);

// Statische Seiten (Popup, Bericht): data-en / data-en-title ersetzen den deutschen Text
export function localizePage() {
  document.documentElement.lang = LANG;
  if (LANG === 'de') return;
  for (const el of document.querySelectorAll('[data-en]')) el.innerHTML = el.dataset.en;
  for (const el of document.querySelectorAll('[data-en-title]')) el.title = el.dataset.enTitle;
}
