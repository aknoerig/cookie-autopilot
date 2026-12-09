// Checks the translations: every key used in src/ exists in every locale, no locale has
// unknown keys, and $1 … $9 placeholders match English. Run: npm run check-i18n
import { readdirSync, readFileSync } from 'node:fs';

const src = new URL('../src/', import.meta.url);
const code = readdirSync(src)
  .filter((f) => /\.(js|html)$/.test(f))
  .map((f) => readFileSync(new URL(f, src), 'utf8'))
  .join('\n');
const used = new Set(
  [...code.matchAll(/i18n\('([A-Za-z0-9]+)'/g), ...code.matchAll(/data-i18n(?:-title)?="([A-Za-z0-9]+)"/g)].map((m) => m[1]),
);
used.delete('key'); // the example in i18n.js
const manifestKeys = ['extDescription', 'toggleCommand'];
const load = (lang) => JSON.parse(readFileSync(new URL(`_locales/${lang}/messages.json`, src), 'utf8'));
const en = load('en');
const subs = (s) => (s.match(/\$\d/g) || []).sort().join(',');
let problems = 0;
const fail = (msg) => (problems++, console.log(msg));

for (const k of used) if (!en[k]) fail(`en: missing "${k}"`);
for (const k of Object.keys(en)) if (!used.has(k) && !manifestKeys.includes(k)) fail(`en: unused "${k}"`);
for (const lang of readdirSync(new URL('_locales/', src))) {
  if (lang === 'en') continue;
  const m = load(lang);
  for (const k of Object.keys(en)) {
    if (!m[k]) fail(`${lang}: missing "${k}" (English is used instead)`);
    else if (subs(m[k].message) !== subs(en[k].message)) fail(`${lang}: placeholders of "${k}" differ from English`);
  }
  for (const k of Object.keys(m)) if (!en[k]) fail(`${lang}: unknown key "${k}"`);
}
console.log(problems ? `${problems} problem(s)` : 'All translations complete.');
process.exit(problems ? 1 : 0);
