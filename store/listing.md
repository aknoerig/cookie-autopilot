# Chrome Web Store listing

Everything to paste into the Chrome Web Store developer dashboard. Images are in `store/images/`.

## Upload

- Package: `npm run release` → `release/cookie-autopilot-1.2.0.zip`
- Category: Make Chrome Yours → Privacy & Security
- Language: English is the default; add German as a second listing language.
- Privacy policy URL: https://github.com/aknoerig/cookie-autopilot/blob/main/PRIVACY.md
- Homepage / support URL: https://github.com/aknoerig/cookie-autopilot (support: …/issues)

## Images

| Slot | English | German |
|---|---|---|
| Screenshots (1280×800) | `screenshot-1-countdown-en.png`, `screenshot-2-result-en.png`, `screenshot-3-no-guessing-en.png`, `screenshot-4-report-en.png` | same with `-de` |
| Small promo tile (440×280) | `promo-small-440x280-en.png` | `promo-small-440x280-de.png` |
| Marquee (1400×560, optional) | `promo-marquee-1400x560-en.png` | `promo-marquee-1400x560-de.png` |
| Store icon (128×128) | `src/icons/icon128.png` | |

The screenshots show demo pages without real brands (`store/make-images/`, can be regenerated).

---

## English

**Name:** Cookie Autopilot

**Summary (max. 132 characters, comes from `_locales/en/messages.json`):**
Answers cookie banners the way you prefer – with a countdown so you can step in, and a short note on what happened.

**Description:**

Cookie banners, answered your way – and you see every click before it happens.

Choose once: "Essential only" rejects everything optional, "Accept all" agrees to everything. From then on, Cookie Autopilot answers cookie banners for you. A small ring appears over the exact button it is about to click and counts down for two seconds. Press Esc or click anywhere to stop it.

★ Works with the big consent platforms
OneTrust, Cookiebot, Usercentrics, Didomi, Sourcepoint, consentmanager, TrustArc and many more: about 1,900 rules from DuckDuckGo's open-source autoconsent library, plus text detection for banners without a rule. Also inside iframes and shadow DOM.

★ You stay in control
Adjust the countdown from 0 to 5 seconds. Pause any site with one click, or everything with Alt+Shift+K. A short note after each answer shows what was clicked.

★ No guessing
Some sites make rejecting impossible: "pay or okay" walls, banners with only an accept button, settings that can't be saved. Cookie Autopilot then clicks nothing, tells you why, and offers the remaining choice as a button you press yourself. It never clicks buttons that lead to a subscription, payment or sign-in.

★ See what's stored
The cookie report lists every cookie of the site and the third parties it loaded, marks what is new since your answer, and shows the consent signal (IAB TCF) the site passes on to advertisers.

★ Private by design
No servers, no analytics, no account, no remote code. Everything runs in your browser. Open source (MIT): https://github.com/aknoerig/cookie-autopilot

Available in English and German.

---

## Deutsch

**Name:** Cookie Autopilot

**Kurzbeschreibung (max. 132 Zeichen, kommt aus `_locales/de/messages.json`):**
Beantwortet Cookie-Banner nach deiner Vorliebe – mit Countdown zum Eingreifen und kurzem Hinweis, was passiert ist.

**Beschreibung:**

Cookie-Banner, beantwortet wie du willst – und du siehst jeden Klick, bevor er passiert.

Einmal wählen: „Nur Essenzielle“ lehnt alles Optionale ab, „Alle akzeptieren“ stimmt allem zu. Ab dann beantwortet Cookie Autopilot Cookie-Banner für dich. Ein kleiner Ring erscheint über genau dem Knopf, der gleich geklickt wird, und zählt zwei Sekunden herunter. Esc oder ein Klick irgendwohin hält ihn an.

★ Funktioniert mit den großen Consent-Plattformen
OneTrust, Cookiebot, Usercentrics, Didomi, Sourcepoint, consentmanager, TrustArc und viele mehr: rund 1.900 Regeln aus DuckDuckGos Open-Source-Bibliothek autoconsent, dazu Texterkennung für Banner ohne Regel. Auch in iframes und Shadow DOM.

★ Du behältst die Kontrolle
Countdown zwischen 0 und 5 Sekunden einstellbar. Jede Seite mit einem Klick pausieren, oder alles mit Alt+Shift+K. Ein kurzer Hinweis nach jeder Antwort zeigt, was geklickt wurde.

★ Kein Raten
Manche Seiten machen Ablehnen unmöglich: „Pay or Okay“-Wände, Banner nur mit Zustimmen-Knopf, Einstellungen, die sich nicht speichern lassen. Dann klickt Cookie Autopilot nichts, sagt dir warum und bietet die verbleibende Wahl als Knopf an, den du selbst drückst. Knöpfe, die zu Abo, Bezahlung oder Login führen, klickt es nie.

★ Sehen, was gespeichert ist
Der Cookie-Bericht listet alle Cookies der Seite und der Drittanbieter, die sie geladen hat, markiert, was seit deiner Antwort neu ist, und zeigt das Einwilligungs-Signal (IAB TCF), das die Seite an Werbepartner weitergibt.

★ Privat von Grund auf
Keine Server, keine Analyse, kein Konto, kein nachgeladener Code. Alles läuft in deinem Browser. Open Source (MIT): https://github.com/aknoerig/cookie-autopilot

Auf Deutsch und Englisch.

---

## Privacy practices tab

**Single purpose:**
Cookie Autopilot answers cookie consent banners on websites according to the one preference the user sets (essential only or accept all), and shows the user what it clicked and which cookies the site stored.

**Permission justifications:**

| Permission | Justification |
|---|---|
| `storage` | Stores the user's settings (on/off, mode, countdown length, paused sites) in chrome.storage.sync, and the per-tab result and cookie snapshot in chrome.storage.session (memory only, cleared when the tab closes or the browser quits). |
| `scripting` | Runs autoconsent's predefined, bundled snippets in the page's main world, because some consent platforms can only be answered through their JavaScript API, and reads the page's IAB TCF consent signal (__tcfapi) for the cookie report. No remote code is ever executed. |
| `cookies` | Reads (never changes) the cookies of the current site and of the domains it loaded, to show them in the cookie report and to mark which ones are new since the user's answer. |
| `webRequest` | Observes, non-blocking, which host names a tab loads, so that the cookie report can include third-party cookies of those domains. Only host names are kept, in session memory. No request is blocked or modified. |
| Host permission `http://*/*`, `https://*/*` | Cookie banners appear on any website, so the content script must run on all sites to detect and answer them. The same host access is needed for the cookies and scripting calls above on the site the user is visiting. |

**Remote code:** No, I am not using remote code. (All JavaScript and the banner rules are bundled in the package.)

**Data usage:** Leave every data type unchecked. The extension does not collect or transmit any user data; cookies and visited host names are only processed locally in the browser for the cookie report and never leave the device.

Certify all three statements:
- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

## Notes for review (optional field)

The extension clicks buttons in cookie banners only. In "Essential only" mode it never consents on the user's behalf where rejecting is impossible; it shows a note and lets the user decide. Test: install, visit any site with a cookie banner, watch the countdown ring over the reject button. Source code: https://github.com/aknoerig/cookie-autopilot
