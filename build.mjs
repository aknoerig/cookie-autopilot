// Baut die Extension nach dist/ (das ist der Ordner, den du in Chrome lädst).
import * as esbuild from 'esbuild';
import { cpSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const watch = process.argv.includes('--watch');
const out = 'dist';

rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}/rules`, { recursive: true });

// Regeln aus autoconsent übernehmen
cpSync(require.resolve('@duckduckgo/autoconsent/rules/rules.json'), `${out}/rules/rules.json`);
cpSync(require.resolve('@duckduckgo/autoconsent/rules/compact-rules.json'), `${out}/rules/compact-rules.json`);

// Statische Dateien
cpSync('src/icons', `${out}/icons`, { recursive: true });
cpSync('src/_locales', `${out}/_locales`, { recursive: true });
cpSync('src/popup.html', `${out}/popup.html`);
cpSync('src/popup.css', `${out}/popup.css`);
cpSync('src/report.html', `${out}/report.html`);
cpSync('src/report.css', `${out}/report.css`);

// Manifest mit der autoconsent-Version im Namen der Regeln
const acVersion = JSON.parse(readFileSync(new URL('./node_modules/@duckduckgo/autoconsent/package.json', import.meta.url))).version;
const manifest = JSON.parse(readFileSync('src/manifest.json', 'utf8'));
manifest.version_name = `${manifest.version} (autoconsent ${acVersion})`;
writeFileSync(`${out}/manifest.json`, JSON.stringify(manifest, null, 2));

const options = {
  entryPoints: {
    background: 'src/background.js',
    content: 'src/content.js',
    popup: 'src/popup.js',
    report: 'src/report.js',
  },
  bundle: true,
  format: 'iife',
  target: 'chrome120',
  outdir: out,
  define: { __AUTOCONSENT_VERSION__: JSON.stringify(acVersion) },
  logLevel: 'info',
};

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
} else {
  await esbuild.build(options);
  console.log(`Fertig: ${out}/ (autoconsent ${acVersion})`);
}
