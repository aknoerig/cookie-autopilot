// All user-facing text lives in _locales/<lang>/messages.json. Chrome picks the language
// from its own UI language and falls back to English (default_locale in the manifest).
// To add a language, copy _locales/en/messages.json to _locales/<code>/ and translate the
// "message" values. $1 … $9 are filled in by the code; keep them in the translation.

// i18n('key') or i18n('key', [sub1, sub2, …])
export function i18n(key, subs) {
  const text = chrome.i18n.getMessage(key, subs === undefined ? undefined : subs.map(String));
  return text || key;
}

export const LOCALE = chrome.i18n.getUILanguage();

// A button label in the quotation marks of the current language.
export const q = (s) => i18n('quoted', [s]);

// Static pages (popup, report): data-i18n sets the text, data-i18n-title the tooltip.
export function localizePage() {
  document.documentElement.lang = LOCALE;
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = i18n(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-title]')) el.title = i18n(el.dataset.i18nTitle);
}
