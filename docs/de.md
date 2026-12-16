# Mitsubishi Comfort (Kumo)

Steuere deine **Mitsubishi-Electric**-Wärmepumpen und -Klimageräte mit
**Kumo-WLAN-Adapter** (PAC-USWHS002-WF und verwandte Modelle, eingerichtet in
der App **Mitsubishi Comfort**, früher **Kumo Cloud**, vor allem in Nordamerika
verkauft) aus Gladys, in deinem lokalen Netzwerk: Ein und Aus, Modus,
Solltemperatur, Lüftergeschwindigkeit, Lamellenrichtung, Raumtemperatur und
Luftfeuchtigkeit. Dazu gibt es ein Dashboard-Widget, zwei Szenenauslöser und
zwei Szenenaktionen.

Gladys spricht direkt mit jeder Inneneinheit, über die lokale API ihres
Adapters. Jede Einheit hat ihren eigenen Schlüssel: Die Integration kann die
Schlüssel einmal mit deinem Mitsubishi-Comfort-Konto aus der Kumo-Cloud holen,
oder du gibst sie selbst ein. Danach bleibt alles in deinem Netzwerk.

> **Ohne die Hardware entwickelt: Rückmeldungen willkommen.** Diese
> Integration wurde nach dem Protokoll gebaut, wie es die freie Bibliothek
> pykumo umsetzt, und gegen simulierte Adapter und eine simulierte Kumo-Cloud
> getestet, nicht gegen eine echte Wärmepumpe. Wenn etwas nicht wie
> beschrieben funktioniert, sag es im
> [Gladys-Forum](https://community.gladysassistant.com) oder in den
> [Issues](https://github.com/guim31/gladys-mitsubishi-comfort/issues). Diese
> Integration steht in keiner Verbindung zu Mitsubishi Electric.

Nicht die richtige Integration? Einheiten von Mitsubishi **Heavy Industries**
mit WF-RAC-Modul nutzen ein anderes Protokoll (Integration
`gladys-mitsubishi-wfrac`), und europäische Einheiten mit **MELCloud**-Adapter
laufen über die MELCloud.

## Was du brauchst

- Gladys Assistant 5.1.0 oder neuer.
- Inneneinheiten mit Kumo-WLAN-Adapter, bereits mit der App Mitsubishi Comfort
  mit deinem WLAN verbunden, im selben Netzwerk wie Gladys.
- Die IP-Adresse jedes Adapters (in der Liste der verbundenen Geräte deines
  Routers). Gib jedem eine feste Adresse (DHCP-Reservierung): Die Cloud kennt
  die lokalen Adressen nicht, die Integration sucht nur dort, wo du es ihr
  sagst.
- Entweder dein **Mitsubishi-Comfort-Konto** (E-Mail und Passwort), das nur
  zum Abrufen der Schlüssel dient, oder die Schlüssel selbst.

## Einrichtung

1. Installiere die Integration aus dem Gladys-Katalog.
2. Gib im Tab **Konfiguration** die **IP-Adressen der Kumo-Adapter** ein,
   durch Kommas getrennt.
3. Gib dein **Mitsubishi-Comfort-Konto** ein (E-Mail und Passwort). Beim
   ersten Start meldet sich die Integration bei der Kumo-Cloud an, holt den
   Schlüssel jeder Einheit des Kontos, speichert sie unter `/data` und
   probiert jede Adresse damit. Die Cloud fragt sie erst wieder, wenn du
   **Nach Inneneinheiten suchen** startest oder eine Einheit ihren Schlüssel
   ablehnt (höchstens alle 6 Stunden).
4. Ohne Konto füllst du **Schlüssel der Einheiten (statt Konto)** mit einem
   Eintrag pro Einheit: `IP,Passwort,cryptoSerial`, das Base64-Passwort und die
   hexadezimale Crypto-Seriennummer aus der Datei `kumo_cfg.json` von pykumo
   oder hass-kumo. Trenne die Einträge durch Semikolons.
5. Wähle das **Aktualisierungsintervall** (standardmäßig 30 Sekunden) und die
   **Sprache der Gerätenamen** und speichere.
6. Öffne den Tab **Entdecken** und füge die gewünschten Inneneinheiten hinzu.

**Nach Inneneinheiten suchen** holt die Schlüssel erneut (wenn ein Konto
eingetragen ist), probiert jede Adresse und zeigt in Grün die Einheiten, die
antworten, oder in Rot, warum keine antwortet: eine stumme Adresse, ein
Adapter, der jeden Schlüssel ablehnt, ein von der Cloud abgelehntes Konto.

Ändert sich die Kumo-Cloud erneut und lassen sich die Schlüssel nicht mehr
abrufen, sagt die Integration es; bereits gefundene Einheiten funktionieren
weiter, und von Hand eingegebene Schlüssel funktionieren immer.

## Die Geräte in Gladys

Ein Gerät pro Inneneinheit, benannt nach der Einheit (ihr Name in der App), zum
Beispiel „Mitsubishi Living Room“:

| Funktion              | Was sie tut                                                                |
| --------------------- | -------------------------------------------------------------------------- |
| Klimagerät            | Ein und Aus                                                                |
| Modus                 | Auto, Kühlen, Heizen, Entfeuchten, Lüften — nur die der Einheit            |
| Solltemperatur        | Die Solltemperatur des aktuellen Modus, in den Grenzen der Einheit (°C)    |
| Raumtemperatur        | Die von der Einheit gemessene Temperatur                                   |
| Luftfeuchtigkeit      | Nur mit einem Kumo-Funksensor oder einem MHK2-Thermostat                   |
| Lüftergeschwindigkeit | Niedrig bis Hoch, und Auto, falls die Einheit es hat                       |
| Lamellenrichtung      | Auto, Schwenken (falls verfügbar) und fünf Positionen, von oben nach unten |

So bildet die Integration die Einheit ab:

- Eine Kumo-Einheit hat keinen eigenen Ein/Aus-Schalter: „Aus“ ist einer ihrer
  Modi. Einschalten nimmt den letzten Modus wieder auf. Ein **Modus, der bei
  ausgeschalteter Einheit gewählt wird, wird gemerkt** und beim nächsten
  Einschalten genutzt: Er startet die Einheit nicht.
- Die Einheit hat eine Solltemperatur zum Heizen und eine zum Kühlen. Die
  **Solltemperatur** ist die des aktuellen Modus (Kühlen und Entfeuchten nutzen
  die zum Kühlen). In **Auto** zeigt sie die Mitte der beiden, und eine
  Änderung verschiebt beide mit gleichem Abstand.
- Solltemperaturen werden auf 0,5 °C gerundet und in den Grenzen der Einheit
  gehalten.

Die Einheiten werden alle 30 Sekunden gelesen (einstellbar): Änderungen über
die Fernbedienung, ein Thermostat oder die App Comfort erscheinen in dieser
Zeit in Gladys. Eine Einheit, die nicht mehr antwortet, wird als nicht
erreichbar angezeigt und kommt von selbst zurück.

## Dashboard-Widget

**Mitsubishi-Wärmepumpen** zeigt alle in Gladys hinzugefügten Inneneinheiten
auf einer Karte, mit dem, was jede tut (Modus, Solltemperatur, Raumtemperatur,
ein zu reinigender Filter oder „Antwortet nicht“), und eine Taste **Alle
ausschalten**. Die Taste lässt sich in den Widget-Einstellungen ausblenden.

## Szenen

### Auslöser

**Inneneinheit außerhalb von Gladys geändert** löst aus, wenn jemand eine
Einheit mit der Fernbedienung, einem Thermostat oder der App Comfort ein- oder
ausschaltet oder Modus oder Solltemperatur ändert. Befehle von Gladys lösen
ihn nie aus. Filter: die Inneneinheit und die **Änderung** (**Eingeschaltet**,
**Ausgeschaltet**, **Modus oder Solltemperatur geändert**). Variablen:
`change`, `power` (`on`, `off`), `mode` (`auto`, `cool`, `heat`, `dry`,
`fan`), `target_temperature`, `indoor_temperature`.

**Filter muss gereinigt werden** löst einmal aus, wenn eine Einheit beginnt zu
melden, dass ihr Filter gereinigt werden muss (nicht beim Start der
Integration, wenn die Warnung schon da war).

### Aktionen

**Mit Einstellungen starten** startet eine Einheit in einem Modus und optional
mit Solltemperatur (10 bis 31 °C) und Lüftergeschwindigkeit, in einer einzigen
Anfrage. Ausgabe: die Raumtemperatur.

**Alle Inneneinheiten ausschalten** schaltet alle eingeschalteten Einheiten in
Gladys aus, auch die, die nach dem Erstellen der Szene hinzugefügt wurden.
Ausgabe: wie viele ausgeschaltet wurden. Eine nicht erreichbare Einheit wird übersprungen. Die Aktion schlägt fehl (in Rot), solange
keine Einheit in Gladys ist.

### Szenenideen

- Beim Verlassen des Hauses: **Alle Inneneinheiten ausschalten**.
- Heimkommen an einem heißen Tag: **Mit Einstellungen starten**, Kühlen auf
  24 °C.
- **Filter muss gereinigt werden**: Schick dir eine Nachricht.
- **Inneneinheit außerhalb von Gladys geändert** mit **Eingeschaltet**, während
  ein Fenster offen ist: Schick eine Erinnerung.

## Fehlerbehebung

- **„Keine Antwort von …“**: Prüfe die Adresse, ob die Einheit Strom hat und
  ob der Adapter im WLAN ist (seine LED, die App Comfort).
- **„Kein gültiger Schlüssel für …“**: Der Adapter antwortet, lehnt aber jeden
  Schlüssel ab. Gib dein Konto ein (oder prüfe es) und starte **Nach
  Inneneinheiten suchen**; bei eingegebenen Schlüsseln prüfe den Eintrag dieser
  Adresse.
- **Der Adapter hat keinen Speicher mehr** (`serializer_error`,
  `__no_memory`): Kumo-Adapter sind klein, und manche hängen sich auf. Trenne
  die Inneneinheit kurz vom Strom (am Sicherungsautomaten). Vermeide ein
  Aktualisierungsintervall unter 30 Sekunden und andere Werkzeuge, die
  dieselben Adapter abfragen.
- **Das Konto wird abgelehnt**: Prüfe E-Mail und Passwort in der App
  Mitsubishi Comfort.
- Für mehr Details setze `LOG_LEVEL=debug` im Container; Schlüssel und
  Passwörter werden nie in die Protokolle geschrieben.

## Grenzen

- Ohne die Hardware entwickelt: Das Verhalten echter Adapter (Antworten,
  Verzögerungen, Fehler) kann von den simulierten abweichen.
- Das Abrufen der Schlüssel folgt der Kumo-Cloud-API, die pykumo nutzt;
  Mitsubishi kann sie jederzeit ändern. Die Steuerung selbst ist lokal und
  hängt nicht davon ab.
- Keine automatische Erkennung: Die Adapter werden über ihre IP-Adresse
  angegeben.
- Nicht unterstützt: Kumo Station, Zeitpläne, externe Temperaturquelle,
  MHK2-Halten, Lamellen auf einer zweiten Achse.
- Nur periodisches Lesen: Eine anderswo gemachte Änderung erscheint beim
  nächsten Lesen.
- Fahrenheit: Der Adapter arbeitet in Celsius; Gladys rechnet für die Anzeige
  um.

Credits: Protokoll nach [pykumo](https://github.com/dlarrick/pykumo) und
[hass-kumo](https://github.com/dlarrick/hass-kumo) von Doug Larrick und
Mitwirkenden (MIT). Mitsubishi Electric, Kumo und Mitsubishi Comfort sind
Marken ihrer Inhaber.
