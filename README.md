# Cookie Autopilot

**Cookie banners, answered your way – and you can see every click before it happens.**

Cookie Autopilot is a Chrome extension that answers cookie banners for you. Pick once: **Essential only** (reject everything optional) or **Accept all**. From then on, a small ring appears over the button it is about to click, counts down for two seconds, and then clicks. Press Esc or click anywhere to stop it.

## Highlights

- **One choice, every site.** Essential only or Accept all, for OneTrust, Cookiebot, Usercentrics, Didomi, Sourcepoint, consentmanager, TrustArc and many more: about 1,900 banner rules from DuckDuckGo's open-source [autoconsent](https://github.com/duckduckgo/autoconsent), plus text detection for banners without a rule.
- **You stay in control.** The countdown ring points at the exact button. Esc, a click on the ring or anywhere on the page cancels. Pause any site with one click, or everything with Alt+Shift+K.
- **No guessing.** Where a site makes rejecting impossible ("pay or okay" walls, banners with no reject button, settings that can't be saved), Cookie Autopilot clicks nothing, tells you why, and offers the remaining choice as a button for you to press.
- **Never signs you up.** Buttons that lead to a subscription, payment or sign-in ("Reject & subscribe", "Log in with Contentpass") are never clicked.
- **See what's stored.** The cookie report lists every cookie of the site and the third parties it loaded, marks what is new since your answer, and shows the consent signal (IAB TCF) the site passes on to advertisers.
- **Private by design.** No servers, no analytics, no account, no remote code. Everything runs in your browser. See [PRIVACY.md](PRIVACY.md).
- **Open source.** MIT licensed. English and German, and ready for more languages.

## Install

- **Chrome Web Store:** coming soon.
- **From source:** `npm install && npm run build`, then open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the `dist/` folder.

## How it handles tricky banners

| Situation | What Cookie Autopilot does |
|---|---|
| Normal banner with a reject or accept button | Countdown over that button, then click |
| Reject only works through the settings dialog | Opens the settings, rejects each optional purpose, saves (one countdown for the whole flow) |
| Pay or okay: accept or subscribe, no free way to reject | In Essential only: clicks nothing and offers the accept button as your own click. In Accept all: accepts |
| The site requires some purposes for free use, or keeps "Save" locked until you accept them | Rejects the rest and lists those purposes, with a button to accept just those |
| A rule would only hide the banner | Essential only: hides it and says it was not answered. Accept all: clicks the accept button if there is exactly one, otherwise leaves it to you |
| The banner comes back, or the click had no effect | No second attempt; tells you to choose yourself |
| Reject leads to a sign-in page | Answers nothing there and tells you |

Tabs opened in the background are left alone until you first look at them: the countdown starts when the tab comes to the front, pauses while you are on another tab, and the result note stays until you have seen it.

The toolbar badge shows the result per tab: ✓ answered, ? your call, ! failed, – cancelled, II paused.

There is no "reject even essential cookies" mode: no banner offers it, so Essential only is already the strictest answer.

## Privacy

Cookie Autopilot sends nothing anywhere. The banner rules ship inside the extension. Cookie reports are built on your device and kept only in memory until the browser closes. Your settings are stored with `chrome.storage.sync`, so Chrome syncs them between your own devices if you use Chrome Sync. Details: [PRIVACY.md](PRIVACY.md).

## Language

The extension follows Chrome's display language: German if Chrome is set to German, English otherwise. Button and purpose names in notes come from the site itself and stay in the site's language.

**Add a language:** copy `src/_locales/en/messages.json` to `src/_locales/<code>/messages.json` (for example `fr`), translate the `message` values and keep `$1` … `$9`, which the code fills in. The `description` fields are notes for translators. `npm run check-i18n` reports missing keys and placeholder mismatches.

## Development

```bash
npm install
npm run build      # build into dist/
npm run watch      # rebuild on change
npm run update     # pull the latest autoconsent rules, then build
npm run release    # build and pack release/cookie-autopilot-<version>.zip for the Chrome Web Store
```

After a build, click ↻ for Cookie Autopilot in `chrome://extensions`.

### Project layout

- `src/background.js`: service worker. Serves rules and config to autoconsent, runs its predefined page snippets, keeps the badge and per-tab status.
- `src/content.js`: runs in every frame. Drives autoconsent, decides whether to act or leave it to you, shows the countdown, logs clicks.
- `src/ui.js`: countdown ring and notes, in a closed shadow DOM in the top layer so page styles and modal dialogs can't interfere.
- `src/popup.*`, `src/report.*`: the toolbar menu and the cookie report. `src/cookies.js` collects the report's data, `src/cookie-db.js` holds the small list of well-known cookie names.
- `src/i18n.js`, `src/_locales/`: all user-facing text.
- `build.mjs`: esbuild bundling into `dist/`.
- `store/`: Chrome Web Store listing texts and permission justifications (`listing.md`), images, and the scripts that make them (`make-images/`).
- `scripts/check-i18n.mjs`: checks that every locale has all keys and matching placeholders.

### Testing on real sites

`test/real/` loads `dist/` into Chromium via Playwright and opens real sites, with a fresh profile per site and mode. It records what the extension did, whether the banner returns after a reload, the TCF signal, a detection log and screenshots in `test/real/out/`.

```bash
cd test/real && npm install && npx playwright install chromium
export CHROME="$(node -e "console.log(require('playwright').chromium.executablePath())")"
node run.mjs                              # 25 popular German sites, both modes
node run.mjs accept,reject @eu @us        # lists from lists.mjs: @de (default), @eu, @us
node run.mjs reject spiegel.de heise.de   # any sites
PARALLEL=8 COUNTDOWN=1000 node run.mjs @eu
```

`CHROME` must point to full Chromium: Playwright's headless shell can't load extensions. Sites with bot protection show the automated browser a block page; check those by hand in normal Chrome.

### Local test: background tabs

`test/local/background-tab.mjs` needs no network: it serves a small banner page, opens it in a background tab and checks that nothing is clicked while the tab is hidden, that the countdown runs once the tab is shown and pauses while you look away, and that the click happens while the tab is visible. Screenshots of the countdown and the result note go to `test/local/out/`. It starts Chrome itself instead of through Playwright, because Playwright makes every page report itself as visible (so `test/real/` always runs as if the tab were in front).

```bash
CHROME=/path/to/chromium node test/local/background-tab.mjs   # HEADED=1 to watch, COUNTDOWN=ms
```

### Local test: mock banners

`test/local/mock-banners.mjs` needs no network either (it uses Playwright from `test/real/`). It serves mock pages for cases found on real sites: a banner deep in nested shadow roots with a second layer and a text link "ablehnen" (joyn.de), the same with a page reload right after the answer and appearing only after 40 s, and a Sourcepoint-like message iframe that is loaded hidden and shown only later (bergfex.de).

```bash
CHROME=/path/to/chromium node test/local/mock-banners.mjs   # HEADED=1 to watch, DBG=1 for the page console
```

### Troubleshooting

- Something odd on a site: click **Pause here** in the note, or press Alt+Shift+K.
- Errors appear with the prefix `[Cookie Autopilot]` in the page console and in the service worker console (`chrome://extensions`).

## License

MIT, see [LICENSE](LICENSE). The bundled autoconsent library is MPL-2.0; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
