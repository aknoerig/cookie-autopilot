# Privacy policy – Cookie Autopilot

*Last updated: 9 December 2026*

**Short version: Cookie Autopilot does not collect, send or sell any data. Everything it does happens inside your browser.**

## What the extension processes, and where it stays

| Data | Why | Where it is kept |
|---|---|---|
| Your settings: on/off, mode (Essential only / Accept all), countdown length, notes on/off, list of paused sites | So the extension behaves the way you chose | `chrome.storage.sync` in your browser. If you use Chrome Sync, Chrome copies these settings to your other devices through your Google account. The developer never receives them. |
| Per tab: which banner was found and what was clicked | To show the result in the toolbar menu and in notes | `chrome.storage.session` (memory only). Deleted when the tab closes or the browser quits. |
| Cookies of the site you are on and of the domains it loaded in that tab, plus a snapshot of their values just before the extension answers a banner | For the cookie report and the "new since your answer" marks | Read with the `cookies` permission only when the report or menu needs them; the snapshot lives in `chrome.storage.session` and is deleted when the tab closes or the browser quits. |
| Host names of the requests a tab makes (no paths, no content) | So the cookie report can include third-party cookies of those domains | `chrome.storage.session`, deleted when the tab closes or the browser quits. |
| The site's consent signal (IAB TCF), if the site provides one | Shown in the cookie report | Read from the page when you open the toolbar menu or the report; not stored. |

## What the extension does not do

- It has no server, and it sends no data to the developer or to anyone else.
- It contains no analytics, tracking or advertising.
- It does not load or run code from the internet. The banner rules ship inside the extension and only change when the extension is updated.
- It does not change or delete cookies itself. It only clicks the buttons of the site's own cookie banner, as you chose.

## Third parties

The banner detection uses DuckDuckGo's open-source library [autoconsent](https://github.com/duckduckgo/autoconsent), bundled into the extension. It runs locally and makes no network requests of its own.

## Contact

Questions or concerns: open an issue at https://github.com/aknoerig/cookie-autopilot/issues.

---

# Datenschutzerklärung – Cookie Autopilot

**Kurz: Cookie Autopilot erhebt, sendet und verkauft keine Daten. Alles passiert in deinem Browser.**

- **Einstellungen** (an/aus, Modus, Countdown, Hinweise, pausierte Seiten) liegen in `chrome.storage.sync`. Wenn du Chrome Sync nutzt, überträgt Chrome sie über dein Google-Konto auf deine anderen Geräte. Der Entwickler bekommt sie nie.
- **Ergebnis pro Tab** (welches Banner, was geklickt wurde), **Cookie-Schnappschuss** vor der Antwort und die **Host-Namen**, die ein Tab lädt, liegen nur im Arbeitsspeicher (`chrome.storage.session`) und werden gelöscht, wenn der Tab geschlossen oder der Browser beendet wird.
- **Cookies** der aktuellen Seite und der von ihr geladenen Domains werden nur für den Cookie-Bericht gelesen, nie verändert oder gelöscht.
- **Einwilligungs-Signal (TCF)** der Seite wird nur beim Öffnen des Menüs oder Berichts gelesen und nicht gespeichert.
- Kein Server, keine Analyse, kein Tracking, keine Werbung, kein nachgeladener Code. Die Banner-Regeln (DuckDuckGo autoconsent) sind Teil der Erweiterung.

Fragen: https://github.com/aknoerig/cookie-autopilot/issues
