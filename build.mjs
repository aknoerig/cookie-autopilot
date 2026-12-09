// Builds the extension into dist/ (the folder you load in Chrome).
// `node build.mjs --release` also packs dist/ into release/cookie-autopilot-<version>.zip for the Chrome Web Store.
import * as esbuild from 'esbuild';
import { cpSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const watch = process.argv.includes('--watch');
const release = process.argv.includes('--release');
const out = 'dist';

rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}/rules`, { recursive: true });

// Copy the rules from autoconsent
cpSync(require.resolve('@duckduckgo/autoconsent/rules/rules.json'), `${out}/rules/rules.json`);
cpSync(require.resolve('@duckduckgo/autoconsent/rules/compact-rules.json'), `${out}/rules/compact-rules.json`);

// Static files
cpSync('src/icons', `${out}/icons`, { recursive: true });
cpSync('src/_locales', `${out}/_locales`, { recursive: true });
cpSync('src/popup.html', `${out}/popup.html`);
cpSync('src/popup.css', `${out}/popup.css`);
cpSync('src/report.html', `${out}/report.html`);
cpSync('src/report.css', `${out}/report.css`);

// Licenses: our own, and those of the bundled libraries
cpSync('LICENSE', `${out}/LICENSE`);
cpSync('THIRD_PARTY_NOTICES.md', `${out}/THIRD_PARTY_NOTICES.md`);
mkdirSync(`${out}/licenses`, { recursive: true });
cpSync('node_modules/@duckduckgo/autoconsent/LICENSE', `${out}/licenses/autoconsent-MPL-2.0.txt`);

// Manifest, with the autoconsent version in version_name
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
  console.log(`Done: ${out}/ (autoconsent ${acVersion})`);
  if (release) {
    // The ZIP to upload to the Chrome Web Store: the contents of dist/, manifest.json at the top level.
    const zip = `release/cookie-autopilot-${manifest.version}.zip`;
    mkdirSync('release', { recursive: true });
    rmSync(zip, { force: true });
    execFileSync('zip', ['-qrX', `../${zip}`, '.', '-x', '.*'], { cwd: out });
    console.log(`Release: ${zip}`);
  }
}
