# Camori

Camori ist eine schlanke Kalender-Desktop-App auf Basis von [Tauri 2](https://tauri.app) (Rust) und React. Sie ersetzt die bisherige Kalender-App und orientiert sich optisch an den Screenshots in [`docs/referenz/`](docs/referenz).

Die App kennt genau einen Inhaltstyp: **Termine**. Sie synchronisiert sich mit **Google Calendar** und **Outlook (Microsoft 365)**, etwa für den Firmenkalender, und enthält zusätzlich einen lokalen Kalender, der auch ohne verbundenes Konto funktioniert.

## Funktionen

- **Ansichten:** Tag, Woche, Monat, Agenda, 2 Wochen und eine frei wählbare Anzahl von Tagen (1–9). Optionen für Wochenenden, ausgegraute vergangene Termine, abgelehnte Termine und das Zusammenführen doppelter Termine.
- **Responsive:** Das Layout passt sich jeder Fenstergröße an. In schmalen Fenstern zeigt die Zeitleiste weniger Tage, der Termin-Editor öffnet sich als Bottom-Sheet und die Einstellungen werden vollflächig angezeigt.
- **Termine:** anlegen per Klick oder Ziehen in der Zeitleiste, verschieben und in der Länge ändern per Drag & Drop. Der Editor enthält:
  - Titel, ganztägig, Start, Ende und Zeitzone
  - Wiederholung mit Vorlagen und eigenen Regeln
  - Ort
  - ein **optionales Feld für einen Videokonferenz-Link** mit „Beitreten“-Button (es gibt keine Anbindung an einen Videokonferenz-Dienst)
  - Erinnerung
- **Serien:** Änderungen und Löschungen gelten wahlweise für „Nur diesen Termin“ oder „Alle Termine“.
- **Kontextmenü:** Terminfarbe, Meeting beitreten, Meeting-Link kopieren, Termin kopieren, einfügen und löschen.
- **Rückgängig:** Löschen und Bearbeiten lassen sich für eine einstellbare Zeit über „Rückgängig“ bzw. <kbd>Strg</kbd>+<kbd>Z</kbd> zurücknehmen.
- **Designs:** alle 34 Material-Themes aus `src/themes/themes.yml` (Material, Material 2 und Weitere), dazu „System“, das je nach Betriebssystem-Einstellung Darker oder Lighter wählt.
- **Einstellungen** (Zahnrad oben rechts oder <kbd>Strg</kbd>+<kbd>,</kbd>): nur die zwei Bereiche **Kalender** (OAuth-Zugangsdaten eintragen, Google und Outlook verbinden und verwalten, Kalender aktivieren, Farben) und **Allgemein** mit eigenen Einträgen in der linken Navigation für Sprache & Format, Kalenderansicht, Darstellung, Desktop-App und Bearbeiten.
- **Desktop-Integration:**
  - eigene Titelleiste
  - Start beim Systemstart
  - globales Tastenkürzel <kbd>Alt</kbd>+<kbd>C</kbd>, das die App anzeigt oder einen neuen Termin erstellt
  - globales Befehlsmenü mit <kbd>Strg</kbd>+<kbd>Umschalt</kbd>+<kbd>K</kbd>
  - es läuft nur eine Instanz der App
- **Sprachen:** Deutsch (Standard) und Englisch.

### Tastenkürzel

| Kürzel | Aktion |
|---|---|
| <kbd>Strg</kbd>+<kbd>K</kbd> | Befehlsmenü |
| <kbd>Strg</kbd>+<kbd>,</kbd> | Einstellungen |
| <kbd>D</kbd> / <kbd>W</kbd> / <kbd>M</kbd> / <kbd>A</kbd> / <kbd>X</kbd> | Tag / Woche / Monat / Agenda / 2 Wochen |
| <kbd>Alt</kbd>+<kbd>1</kbd> … <kbd>9</kbd> | Ansicht mit 1–9 Tagen |
| <kbd>T</kbd> | Heute |
| <kbd>←</kbd> <kbd>→</kbd> bzw. <kbd>J</kbd> <kbd>K</kbd> | Zurück / Weiter |
| <kbd>N</kbd> oder <kbd>C</kbd> | Neuer Termin |
| <kbd>Strg</kbd>+<kbd>C</kbd> / <kbd>Strg</kbd>+<kbd>V</kbd> | Termin kopieren / einfügen |
| <kbd>Entf</kbd> | Ausgewählten Termin löschen |
| <kbd>Strg</kbd>+<kbd>Z</kbd> | Rückgängig |
| <kbd>Esc</kbd> | Schließen |

## Bewusst nicht enthalten

Laut Vorgabe wurden folgende Teile der alten App **nicht** übernommen:

- die linke Sidebar komplett, einschließlich Login und Profil
- im Header: Suche, Notifications und Planer
- beim Termin: Notizen, Teilnehmende, die Anbindung an Videokonferenz-Dienste (ersetzt durch das optionale Link-Feld) und „Beschäftigt / Öffentlich“
- die Inhaltstypen Frame, Aufgaben und Routinen
- in den Einstellungen alle Bereiche außer „Kalender“ (nur Google und Outlook) und „Allgemein“ (ohne Aufgaben & Routinen)

Daraus folgt außerdem:

- Die Erinnerung wird als Eigenschaft des Termins gespeichert und mit Google bzw. Outlook synchronisiert. Camori zeigt aber selbst keine Systembenachrichtigungen an.
- Die Option „Signatur in Terminen“ aus „Allgemein“ der alten App entfällt, weil sie in die Terminnotizen schreibt.

## Voraussetzungen

- **Node.js** ≥ 20.19 (oder ≥ 22.12) mit npm
- **Rust** ≥ 1.92 ([rustup](https://rustup.rs))
- die Systempakete, die Tauri benötigt (siehe [Tauri-Voraussetzungen](https://tauri.app/start/prerequisites/)):
  - **Linux:** u. a. `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`
  - **macOS:** Xcode Command Line Tools
  - **Windows:** Microsoft C++ Build Tools und WebView2 (ab Windows 11 vorinstalliert)

## Entwicklung

```bash
npm install
```

Die Desktop-App im Entwicklungsmodus starten (mit Hot Reload):

```bash
npm run tauri dev
```

Nur die Oberfläche im Browser starten (http://localhost:1420). Google und Outlook stehen dort nicht zur Verfügung, der lokale Kalender funktioniert aber:

```bash
npm run dev
```

Tests und Typprüfung:

```bash
npm test
```

```bash
npm run typecheck
```

```bash
cd src-tauri && cargo test
```

Installer bzw. Pakete für das aktuelle Betriebssystem bauen (Ergebnis unter `src-tauri/target/release/bundle/`):

```bash
npm run tauri build
```

## Windows-Build und Releases (GitHub Actions)

Die fertige Windows-Version liegt unter **[Releases](https://github.com/jannikbuscha/Camori/releases)**:

- `Camori_<version>_x64-setup.exe`: der Installer (installiert bei Bedarf auch WebView2),
- `Camori_<version>_x64-portable.exe`: läuft ohne Installation, setzt aber WebView2 voraus (ab Windows 11 vorinstalliert).

Der Workflow [`.github/workflows/windows-build.yml`](.github/workflows/windows-build.yml) baut sie automatisch:

- **Wann:** bei jedem Push auf `main`, bei Pull Requests auf `main`, bei Tags `v*` und manuell über *Actions → Windows-Build → Run workflow*.
- **Was:** Er führt die Tests aus, baut die App und hängt beide Dateien als Artefakt **`Camori-windows-x64`** an den Lauf (GitHub löscht Artefakte nach 90 Tagen).
- **Release:** Bei einem Push auf `main` legt er das Release **`v<version>`** an, wobei die Version aus `src-tauri/tauri.conf.json` stammt. Gibt es das Release für diese Version schon, bleibt es unverändert. Für ein neues Release also die Version erhöhen, und zwar einheitlich in `package.json`, `src-tauri/tauri.conf.json` und `src-tauri/Cargo.toml`. Ein Push eines Tags `v*` erstellt bzw. aktualisiert das Release zu diesem Tag.

Optional bettet der Workflow die OAuth-Zugangsdaten in die `.exe` ein. Dazu unter *Settings → Secrets and variables → Actions* die Repository-Secrets `CAMORI_GOOGLE_CLIENT_ID`, `CAMORI_GOOGLE_CLIENT_SECRET`, `CAMORI_MS_CLIENT_ID` und `CAMORI_MS_TENANT` anlegen. Das Repository ist öffentlich, die Releases kann also jeder herunterladen, und die eingebetteten Werte lassen sich aus der `.exe` auslesen. Bei Desktop-Apps gilt das als üblich, weil diese Werte laut Google und Microsoft nicht geheim sind. Einfacher ist es meist, die Secrets wegzulassen und die Zugangsdaten direkt in der App einzutragen (siehe unten).

## Google und Outlook verbinden

Für die Anmeldung nutzt Camori OAuth 2.0 mit PKCE: Die App öffnet den Browser, und die Antwort wird über einen lokalen Port (`127.0.0.1` bzw. `localhost`) empfangen. Dafür braucht die App **eigene OAuth-Client-IDs**, die nicht im Repository liegen.

### Google Calendar

1. In der [Google Cloud Console](https://console.cloud.google.com/) ein Projekt anlegen und die **Google Calendar API** aktivieren.
2. Den OAuth-Zustimmungsbildschirm einrichten und den Scope `https://www.googleapis.com/auth/calendar` hinzufügen. Solange die App im Testmodus ist, die eigenen Konten als Testnutzer eintragen. Bei Google Workspace kann der Typ „Intern“ gewählt werden.
3. Unter *Anmeldedaten* eine **OAuth-Client-ID vom Typ „Desktop-App“** erstellen.
4. Client-ID und Clientschlüssel in Camori eintragen (siehe unten). Bei Desktop-Clients gilt der Clientschlüssel laut Google nicht als geheim.

### Outlook / Microsoft 365

1. Im [Microsoft Entra Admin Center](https://entra.microsoft.com/) unter *App-Registrierungen* eine neue Registrierung anlegen.
2. Als Plattform **„Mobile und Desktopanwendungen“** hinzufügen, mit der Umleitungs-URI `http://localhost`.
3. Unter *API-Berechtigungen* die delegierten Microsoft-Graph-Berechtigungen `User.Read`, `Calendars.ReadWrite` und `offline_access` hinzufügen. Je nach Firmenrichtlinie muss ein Administrator zustimmen.
4. Die **Anwendungs-ID (Client-ID)** in Camori eintragen. Für einen reinen Firmenkalender empfiehlt es sich, zusätzlich die **Verzeichnis-ID (Tenant-ID)** anzugeben. Ohne Angabe wird `common` verwendet.

### Zugangsdaten hinterlegen

**Am einfachsten direkt in der App:** *Einstellungen → Kalender → Zugangsdaten* öffnen, die Werte eintragen und **Speichern** klicken. Beim Klick auf **Google Calendar** bzw. **Outlook Calendar** fragt der Verbindungsdialog die fehlenden Werte auch direkt ab. Camori speichert sie in `oauth.json` (siehe unten). Ein Neustart ist nicht nötig.

Alternativ gibt es Umgebungsvariablen und eingebettete Werte. Bei mehreren Quellen gilt die Reihenfolge Umgebungsvariable, dann `oauth.json` (also die Eingabe in der App), dann beim Build eingebettete Werte. Wird ein Feld durch eine Umgebungsvariable vorgegeben, zeigt die App das unter dem Feld an.

1. **Umgebungsvariablen** beim Start der App:

   | Variable | Bedeutung |
   |---|---|
   | `CAMORI_GOOGLE_CLIENT_ID` | Google-Client-ID |
   | `CAMORI_GOOGLE_CLIENT_SECRET` | Google-Clientschlüssel |
   | `CAMORI_MS_CLIENT_ID` | Microsoft-Anwendungs-ID |
   | `CAMORI_MS_TENANT` | Microsoft-Tenant (optional, Standard `common`) |

2. **Beim Build einbetten:** Wenn dieselben Variablen beim `npm run tauri build` gesetzt sind, werden sie in die App übernommen.

3. **Datei `oauth.json`** im Konfigurationsordner der App. In diese Datei schreibt auch die Eingabe in der App. Sie wird bei jedem Verbindungsversuch neu gelesen.
   - Linux: `~/.config/de.camori.calendar/oauth.json`
   - macOS: `~/Library/Application Support/de.camori.calendar/oauth.json`
   - Windows: `%APPDATA%\de.camori.calendar\oauth.json`

   ```json
   {
     "googleClientId": "…apps.googleusercontent.com",
     "googleClientSecret": "…",
     "microsoftClientId": "00000000-0000-0000-0000-000000000000",
     "microsoftTenant": "contoso.onmicrosoft.com"
   }
   ```

Danach in Camori unter *Einstellungen → Kalender* auf **Google Calendar** oder **Outlook Calendar** klicken und im Browser anmelden.

## Datenspeicherung

- **Einstellungen, lokaler Kalender und Termin-Cache:** `camori.json` im Datenordner der App (Tauri Store).
- **Kontenliste:** `accounts.json` im Datenordner der App.
- **Refresh-Tokens:** im Schlüsselbund des Betriebssystems unter dem Dienst `de.camori.calendar`. Ist kein Schlüsselbund verfügbar, landen sie in `tokens.json` mit den Dateirechten `0600`.
- Ein Konto lässt sich jederzeit unter *Einstellungen → Kalender → Integrationen verwalten* trennen. Dabei werden die gespeicherten Tokens und die zwischengespeicherten Termine des Kontos gelöscht.

## Projektstruktur

```
docs/referenz/         Screenshots der bisherigen App (Vorlage)
scripts/gen_themes.py  erzeugt src/themes/themes.generated.ts aus themes.yml
src/
  components/          Oberfläche (Header, Ansichten, Editor, Menüs, Einstellungen)
  lib/                 Datum/Zeitzonen, Wiederholungsregeln, Layout, i18n, Tauri-Brücke
  state/               Zustand (Einstellungen, Kalender & Sync, UI) und Aktionen
  styles/              CSS
  themes/              themes.yml, generierte Themes und Theme-Logik
src-tauri/
  src/commands.rs      Tauri-Befehle für das Frontend
  src/oauth.rs         OAuth 2.0 mit PKCE und lokalem Redirect
  src/google.rs        Google Calendar API v3
  src/outlook.rs       Microsoft Graph (Outlook-Kalender)
  src/tokens.rs        Token-Verwaltung (Schlüsselbund mit Fallback)
  src/rrule.rs, tz.rs  Wiederholungsregeln, Zeitzonen und Windows/IANA-Zuordnung
```

Nach einer Änderung an `src/themes/themes.yml` die Themes neu erzeugen:

```bash
npm run themes
```
