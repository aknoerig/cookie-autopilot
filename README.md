# Cookie Autopilot

Chrome-Extension (Manifest V3), die Cookie-Banner nach deiner Vorliebe beantwortet und dabei sichtbar macht, was sie tut.

- **Zwei Modi:** „Nur Essenzielle“ (lehnt alles Optionale ab) oder „Alle akzeptieren“.
- **Countdown:** Ein kleiner Kreis mit dem Keks-Symbol über dem Knopf, der gleich geklickt wird (blau = ablehnen, grün = akzeptieren; Standard 2 s, einstellbar 0–5 s). Was genau passiert, zeigt der Tooltip.
  Abbrechen mit **Esc**, Klick auf den Kreis oder irgendein Klick auf die Seite.
- **Toast** oben rechts, halbtransparent und kurz: was geklickt wurde, oder warum nichts passiert ist.
- **Ausschalten:** Schalter im Erweiterungs-Menü, **Alt+Shift+K** (Mac: ⌥⇧K), oder pro Seite pausieren (im Toast oder Menü).

## Installieren

1. Chrome → `chrome://extensions` → oben rechts **Entwicklermodus** an.
2. **Entpackte Erweiterung laden** → den Ordner `dist/` in diesem Verzeichnis wählen.
3. Optional: Puzzle-Symbol → Cookie Autopilot anpinnen.

`dist/` ist fertig gebaut, du brauchst dafür kein npm.

## Cookie-Bericht

Im Erweiterungs-Menü („Cookie-Bericht“) oder im Toast („Cookies“) öffnet sich ein Bericht für den Tab:

- **Was das Plugin getan hat** (abgelehnt, akzeptiert, ausgeblendet, dir überlassen …).
- **Einwilligungs-Signal der Seite** (IAB TCF, falls die Seite es nutzt): für jeden der 11 Zwecke „eingewilligt“, „berechtigtes Interesse“ oder „nein“, dazu die Zahl der Anbieter mit Einwilligung bzw. berechtigtem Interesse.
- **Alle gespeicherten Cookies** der Seite und der Domains, die sie im Tab geladen hat, mit Ablauf, Größe und Eigenschaften. Markiert ist, was **seit deiner Antwort neu oder geändert** ist (das Plugin merkt sich den Zustand direkt vor dem Klick).
- **„Bekannt als“** (Werbung/Analyse/Einwilligung) beruht nur auf einer kleinen Liste bekannter Cookie-Namen (`src/cookie-db.js`). Unbekannte Cookies bleiben unmarkiert, statt geraten zu werden.

Nicht enthalten: Local Storage, IndexedDB und ähnliche Speicher.

## Wie es arbeitet

Die Erkennung und das Klicken übernimmt [autoconsent](https://github.com/duckduckgo/autoconsent) von DuckDuckGo
(MPL-2.0, ~1.900 Regeln für OneTrust, Cookiebot, Usercentrics, Didomi, Sourcepoint, consentmanager, TrustArc u. v. m.,
inkl. Shadow DOM und iframes). Diese Extension hält autoconsent nach dem Erkennen an, zeigt den Countdown
und gibt erst danach das Signal.

**Wo es Grenzen gibt, rät das Plugin nicht**, sondern sagt es dir im Toast und lässt das Banner offen:

| Situation | Was passiert |
|---|---|
| „Pay or Okay“ von Sourcepoint mit „Einstellungen“ (z. B. stern.de) | „Nur Essenzielle“: Einstellungen öffnen → bei jedem Zweck „Ablehnen“ → „Ausgewählten zustimmen“ (ein Countdown für den ganzen Ablauf). „Alle akzeptieren“: „Zustimmen und weiter“ |
| „Pay or Okay“, bei dem die Seite für kostenlose Nutzung bestimmte Zwecke verlangt („Erforderlich für kostenfreie Nutzung“, z. B. welt.de) | Nichts geklickt. Toast listet die verlangten Zwecke und bietet „Diesen N zustimmen“ (Rest wird abgelehnt) – erst dein Klick löst das aus |
| „Pay or Okay“, bei dem „Ausgewählten zustimmen“ gesperrt bleibt, bis man einige Zwecke annimmt, die nur „Zustimmen“ und kein „Ablehnen“ haben (z. B. zeit.de) | Alles Optionale wird abgelehnt, der Dialog bleibt offen. Toast nennt die Zwecke ohne Ablehnen-Knopf und bietet „Diesen N zustimmen“ – erst dein Klick löst das aus |
| „Pay or Okay“, dessen Einstellungen nur „Einverstanden“ anbieten, kein Ablehnen und kein Speichern (z. B. faz.net) | Einstellungen werden geöffnet, dann nichts weiter geklickt. Toast sagt, dass Ablehnen dort nicht geht, und bietet „Einverstanden“ als deinen Klick |
| Banner bietet nur „Zustimmen“, ohne Ablehnen und ohne Einstellungen; die Alternative ist ein Abo außerhalb des Banners (z. B. golem.de) | Nichts geklickt. Toast „Ablehnen geht hier nicht“ und bietet „Zustimmen und weiter“ als deinen Klick |
| Contentpass („Weiter mit Werbung … oder mit Contentpass“, z. B. mtb-news.de) | „Nur Essenzielle“: nichts geklickt – Ablehnen wird dort ohne Abo abgewiesen. Toast erklärt das und bietet „Einwilligen & weiter“ als deinen Klick. „Alle akzeptieren“: „Einwilligen & weiter“ |
| Knöpfe wie „Ablehnen & abonnieren“, „… einloggen“ | werden nie geklickt |
| Banner kommt nach dem Speichern wieder | Kein zweiter Durchlauf, Toast „Bitte selbst entscheiden“ |
| „Pay or Okay“ ohne Einstellungen, oder unbekanntes Banner ohne eindeutigen „Ablehnen“-Knopf (z. B. nur „OK“) | Nichts geklickt, Toast „Bitte selbst entscheiden“ |
| Regel kann das Banner nur ausblenden (Ausnahme: die reine Ausblende-Regel für Sourcepoint ist abgeschaltet, dort wird echt beantwortet oder Bescheid gesagt) | „Nur Essenzielle“: wird ausgeblendet, Toast sagt „nicht beantwortet“. „Alle akzeptieren“: nichts geklickt, Toast |
| Antwort schlägt fehl (auch: „Speichern“ gesperrt oder Dialog bleibt nach dem Klick stehen) | Toast „Nicht beantwortet – bitte selbst wählen“ mit Grund und den Knöpfen, die bis dahin geklickt wurden |
| Banner im Shadow DOM, das erst nach dem Laden erscheint (z. B. ePaaS auf bmw.de) | wird erkannt und normal beantwortet; der Kreis zeigt auf den Knopf im Banner |
| Eigene Pay-or-Okay-Wand der Seite statt CMP-Banner: nur „Zustimmen & weiter“ oder Abo kaufen (z. B. kicker.de) | „Nur Essenzielle“: nichts geklickt, Toast „Ganz ablehnen nur mit Abo“ mit „Zustimmen & weiter“ als deinem Klick. „Alle akzeptieren“: Countdown, dann Zustimmen |
| „Ablehnen“ im Banner führt auf eine eigene Einstellungsseite (z. B. kleinanzeigen.de/gdpr) | Dort wird ohne neuen Countdown „Alle ablehnen …“ geklickt, aber nur, wenn es genau einen solchen Knopf gibt; sonst Toast |
| Kein Knopf eindeutig zuordenbar (Antwort läuft über die Schnittstelle des Banners) | Countdown als kleine Pille unten mittig („Ablehnen“/„Akzeptieren“) statt Kreis über einem Knopf |

„Accept none“ gibt es bewusst nicht: Kein Banner erlaubt es, auch essenzielle Cookies abzulehnen, „Nur Essenzielle“ ist also schon die strengste Antwort.

Der Countdown kommt in der Regel nur beim ersten Besuch einer Seite, weil die Seite sich deine Antwort merkt.

Das Symbol in der Toolbar zeigt pro Tab: ✓ beantwortet, ? bitte selbst entscheiden, ! fehlgeschlagen, – abgebrochen, II pausiert, AUS = global aus.

## Sprache

Das Plugin spricht Deutsch, wenn in Chrome Deutsch als bevorzugte Sprache eingestellt ist (`chrome://settings/languages`, oberste Sprache der Liste), sonst Englisch. Nach einer Änderung dort die Erweiterung in `chrome://extensions` neu laden. Die Namen von Knöpfen und Zwecken in Toasts stammen von der jeweiligen Seite und bleiben in deren Sprache.

## Regeln aktualisieren / selbst bauen

```bash
npm install          # einmalig
npm run update       # neueste autoconsent-Regeln holen und dist/ neu bauen
npm run build        # nur neu bauen (z. B. nach Änderungen in src/)
```

Danach in `chrome://extensions` bei Cookie Autopilot auf ↻ (Neu laden) klicken.

## Aufbau

- `src/background.js` – Service Worker: Regeln/Konfiguration an autoconsent, Eval-Snippets, Badge, Weiterleiten von Toasts an den Hauptframe
- `src/content.js` – läuft in jedem Frame: autoconsent, Entscheidung (handeln oder dem Nutzer überlassen), Countdown, Klick-Protokoll
- `src/ui.js` – Countdown-Kreis und Toasts (geschlossenes Shadow DOM, Top-Layer, damit auch Modal-Dialoge sie nicht verdecken)
- `src/popup.*` – Menü der Erweiterung
- `src/i18n.js`, `src/_locales/` – Sprachwahl (Deutsch/Englisch); Texte stehen als `L('Deutsch', 'English')` direkt im Code
- `build.mjs` – esbuild-Bundling nach `dist/`

## Fehlersuche

- Etwas Seltsames passiert auf einer Seite → im Toast **„Hier pausieren“** oder Alt+Shift+K.
- Konsole der Seite bzw. „Service Worker“ in `chrome://extensions` zeigen Fehler mit dem Präfix `[Cookie Autopilot]`.
