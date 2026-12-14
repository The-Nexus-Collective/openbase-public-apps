// Writes a synthetic Personio people list in the exact shape of a real export (German account, Excel, "all
// attributes", 2026-12-14; docs/designs/hr-bundle/personio-migration.md, "The real export"). The header row is the real
// one, column by column, with its order and its duplicate columns (an empty first copy of `Kinderfreibetrag`,
// `Steuerpflichtige Kirchenzugehörigkeit` and `Kreditkarte`). SYNTHETIC: every person, name, address and number is made
// up; tax IDs, social security numbers and IBANs carry valid check digits so the payroll checks pass. Cells are typed as
// the export types them: numbers for hours, pay, DATEV numbers, tax classes and balances, date cells for dates, text
// for the rest. HR Core, HR Payroll data, HR Leave and HR Time read the same file.
// Run: node essentials/hr-core/tests/fixtures/personio-export/make.mjs
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { strToU8, zipSync } from 'fflate'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../../../..')

export const HEADERS = [
  "Name (bevorzugt)", "Status", "Anstellungsart", "E-Mail", "Standort", "Abteilung", "Team", "Position",
  "is_supervisor", "Überstundenlimit", "Abrechnungsart", "Abweichender Kontoinhaber", "MacBook", "AI cost (30d)",
  "AI tokens (30d)", "Akademischer Grad", "Zugriff blockiert", "Zeiterfassungsrichtlinie", "Wochenstunden",
  "Vorsatzwort", "Vorname (bürgerlich)", "Voraussichtliches Ausbildungsende", "Von Vacation Poland geplante Tage",
  "Von Sonderurlaub - Beerdigung geplante Tage", "Von Krankheit ohne AU geplante Tage",
  "Von Krankheit Kind geplante Tage", "Von Krankheit geplante Tage", "Von Home Office geplante Tage",
  "Von Bildungsurlaub geplante Tage", "Von Bezahlter Urlaub geplante Tage", "Vollzeitstunden", "Vertragsende",
  "Verheiratet? (Familienstand)", "Vergütungsart", "Verbleibender Kontostand von Vacation Poland",
  "Verbleibender Kontostand von Sonderurlaub - Beerdigung", "Verbleibender Kontostand von Mutterschutz",
  "Verbleibender Kontostand von Krankheit ohne AU", "Verbleibender Kontostand von Krankheit Kind",
  "Verbleibender Kontostand von Krankheit", "Verbleibender Kontostand von Home Office",
  "Verbleibender Kontostand von Elternzeit", "Verbleibender Kontostand von Bildungsurlaub",
  "Verbleibender Kontostand von Bezahlter Urlaub", "Vacation Poland/Richtlinie", "USB C Hub",
  "Überstundenrichtlinie", "Überstundenkonto", "Tracker 2", "Tätigkeitsschlüssel", "Tastatur", "Stundenlohn",
  "Studienbescheinigung gültig bis", "Straße", "Steuerpflichtige Kirchenzugehörigkeit",
  "Steuerpflichtige Kirchenzugehörigkeit", "Steueridentifikationsnummer", "Stammkostenstelle (DATEV)",
  "Sonderurlaub - Beerdigung/Richtlinie", "SIM-Karte", "Screen 2", "Screen 1",
  "Schwerbehinderung: Personengruppe ELAN",
  "Schwerbehinderung: Arbeitszeit unter 18 Stunden mit Zulassung durch Arbeitsagentur",
  "Schwerbehinderung: Arbeits-/Ausbildungsende", "Schwerbehindertenstatus",
  "Schwerbehindertenausweis: Ort der Dienststelle", "Schwerbehindertenausweis: Ausweis-Nr./Aktenzeichen",
  "Schwerbehindertenausweis: Ausstellende Behörde", "Schwerbehindertenausweis gültig bis",
  "Schwerbehindertenausweis gültig ab", "Scanner", "Relativlohn", "Positions-ID", "Personengruppenschlüssel", "Ort",
  "Onboarding-Vorlagen", "Onboarding-Status", "Offboarding-Vorlage", "Offboarding-Status",
  "Notfallkontakt voller Name", "Notfallkontakt Handynummer", "Notfallkontakt Beziehung zum Mitarbeiter",
  "Namenszusatz", "Nachname (bürgerlich)", "Mutterschutz/Richtlinie", "Monatsgehalt (FTE)",
  "Monatsgehalt (100% FTE)", "Monatlicher Steuerfreibetrag", "Monatlicher (Steuer) Hinzurechnungsbetrag",
  "Mobil-Tarif", "Microphone", "Maus", "MacBook Halter", "MacBook 2", "Lohnsteuerklasse", "LinkedIn",
  "Letzter Login", "Letzter Arbeitstag", "Kündigungsgrund", "Kündigungsfrist", "Kündigung mitgeteilt am",
  "Kreditkarte", "Kreditkarte", "Krankheit/Richtlinie", "Krankheit Kind/Richtlinie", "Krankenversicherung",
  "Kostenstelle", "Konfession Ehepartner", "Kinderfreibetrag", "Kinderfreibetrag", "Kinder",
  "Jährlicher (Steuer) Hinzurechnungsbetrag", "Jahresgehalt (FTE)", "Jahresgehalt (100\u00a0% FTE)", "iPhone 2",
  "Stellenbezeichnung", "Karrierepfad", "Beitragsgruppe Krankenversicherung",
  "Beitragsgruppe Arbeitslosenversicherung", "Austrittsdatum (aktueller Beschäftigungszeitraum)", "Austrittsdatum",
  "Austrittsart", "Ausbildungsende", "Ausbildungsbeginn", "Aufenthaltserlaubnis gültig bis",
  "Art der Krankenversicherung", "Arbeitszeitmodellrichtlinie", "Arbeitserlaubnis gültig bis",
  "Arbeitnehmerüberlassung", "Anstelldatum", "Anschriftenzusatz", "Android Phone", "Art der Beschäftigung",
  "Webkamera", "Von Elternzeit geplante Tage", "Verschickt", "Tracker 1", "Steuerklasse", "Smart-Watch",
  "Schwerbehinderung: Arbeits-/Ausbildungsbeginn", "Postleitzahl", "Nationalität", "Mitarbeitendenrollen",
  "Land (Adresse)", "Krankheit ohne AU/Richtlinie", "Jährlicher Steuerfreibetrag", "iPhone", "ID", "IBAN",
  "Home Office/Richtlinie", "Höchster Ausbildungsabschluss", "Headset", "Hausnummer", "Haupt- oder Nebenarbeitgeber",
  "Hardware 9", "Hardware 8", "Hardware 7", "Hardware 5", "Hardware 4", "Hardware 3", "Hardware 2", "Hardware 10",
  "Hardware 1", "Gehaltsband", "Gehalt / VWL (Arbeitgeberanteil)", "Gehalt / ÖPNV-Zuschuss",
  "Gehalt / KITA-Zuschuss", "Geburtsname", "Geburtsland", "Geburtsdatum", "FTE", "Fixgehalt", "Faktor",
  "Externe Festplatte", "EU-Sozialversicherungsnummer", "Ersteintrittsdatum", "Enddatum der Probezeit",
  "Eintrittsdatum (aktueller Beschäftigungszeitraum)", "Einladungsstatus",
  "Effektiver Kontostand von Vacation Poland", "Effektiver Kontostand von Sonderurlaub - Beerdigung",
  "Effektiver Kontostand von Krankheit ohne AU", "Effektiver Kontostand von Krankheit Kind",
  "Effektiver Kontostand von Krankheit", "Effektiver Kontostand von Home Office",
  "Effektiver Kontostand von Bildungsurlaub", "Effektiver Kontostand von Bezahlter Urlaub", "Drucker",
  "DATEV Personalnummer", "Bildungsurlaub/Richtlinie", "BIC", "Beschäftigungsart",
  "Berücksichtigung in der Lohnbuchhaltung", "Beitragsgruppe Rentenversicherung",
  "Beitragsgruppe Pflegeversicherung", "Bezahlter Urlaub/Richtlinie", "Von Mutterschutz geplante Tage",
  "Höchster Schulabschluss", "Hardware 6", "Geschlecht", "Führungskraft", "Elternzeit/Richtlinie",
  "Effektiver Kontostand von Mutterschutz", "Sozialversicherungsnummer", "Effektiver Kontostand von Elternzeit",
  "Dauer Probezeit", "Geburtsort"
]

const FULL_TIME = 'Vollzeit 40 h (Mo–Fr)'
const STUDENT = 'Studierende 20 h'
// What every row of the export has: the policies of each absence type, the time tracking and the account's state.
const EVERYONE = {
  Status: 'Aktiv', 'Zugriff blockiert': 'Nein', Einladungsstatus: 'Beigetreten', 'Letzter Login': '11.2026',
  Zeiterfassungsrichtlinie: `Stempeluhr ${FULL_TIME}`, 'Mutterschutz/Richtlinie': 'Mutterschutz', 'Krankheit/Richtlinie': 'Krankheit',
  'Krankheit Kind/Richtlinie': 'Krankheit Kind', 'Home Office/Richtlinie': 'Home Office', 'Elternzeit/Richtlinie': 'Elternzeit',
}
const DE = { 'Land (Adresse)': 'Deutschland', Nationalität: 'Deutschland', 'Bildungsurlaub/Richtlinie': 'Bildungsurlaub', 'Krankheit ohne AU/Richtlinie': 'Krankheit ohne AU' }
const PL = { 'Vacation Poland/Richtlinie': 'Urlaubsregel Polen', 'Verbleibender Kontostand von Vacation Poland': 30, 'Effektiver Kontostand von Vacation Poland': 30 }
const SV_GROUPS = { 'Beitragsgruppe Krankenversicherung': '1 - allgemeiner Beitrag', 'Beitragsgruppe Rentenversicherung': '1 - voller Beitrag', 'Beitragsgruppe Arbeitslosenversicherung': '1 - voller Beitrag', 'Beitragsgruppe Pflegeversicherung': '1 - voller Beitrag' }
const REGULAR = '101 - Sozialversicherungspflichtig Beschäftigte ohne besondere Merkmale'
const pay = (month) => ({ Fixgehalt: month, 'Monatsgehalt (FTE)': month, 'Monatsgehalt (100% FTE)': month, 'Jahresgehalt (FTE)': month * 12, 'Jahresgehalt (100 % FTE)': month * 12 })
const hours = (week, full = week) => ({ Wochenstunden: week, Vollzeitstunden: full, FTE: week / full === 1 ? 1 : week / full })

// One row per person, by header; `#2` names the second column of a header that occurs twice. Dates as YYYY-MM-DD.
export const PEOPLE = [
  {
    ...EVERYONE, ...DE, ...SV_GROUPS, ...pay(8500), ...hours(40),
    'Name (bevorzugt)': 'Henrike Vogel', 'Vorname (bürgerlich)': 'Henrike', 'Nachname (bürgerlich)': 'Vogel', 'E-Mail': 'henrike.vogel@beispiel-software.test',
    ID: 31000001, 'DATEV Personalnummer': 101, Anstellungsart: 'Intern', Beschäftigungsart: 'Festanstellung', Abrechnungsart: 'Fixgehalt', Vergütungsart: 'Fixgehalt',
    Standort: 'Mobil', Abteilung: 'Geschäftsleitung', Team: 'Leitung', Position: 'Geschäftsführerin', is_supervisor: 'Ja', Geschlecht: 'Weiblich',
    Anstelldatum: '2019-04-01', 'Eintrittsdatum (aktueller Beschäftigungszeitraum)': '2019-04-01', Ersteintrittsdatum: '2019-04-01', 'Dauer Probezeit': 'Keine Probezeit',
    Geburtsdatum: '1980-05-12', Geburtsort: 'Hamburg', Geburtsland: 'Deutschland', Straße: 'Lindenallee', Hausnummer: '12', Postleitzahl: '10115', Ort: 'Berlin',
    Lohnsteuerklasse: 3, 'Kinderfreibetrag#2': 1, 'Steuerpflichtige Kirchenzugehörigkeit#2': 'ev - Evangelische Kirchensteuer', 'Verheiratet? (Familienstand)': 'Ja',
    Krankenversicherung: 'Techniker Krankenkasse', 'Art der Krankenversicherung': 'Gesetzlich krankenversichert', Personengruppenschlüssel: REGULAR, 'Haupt- oder Nebenarbeitgeber': 'Hauptarbeitgeber',
    'Berücksichtigung in der Lohnbuchhaltung': 'Ja', BIC: 'TESTDEFFXXX', 'Kündigungsfrist': '2 Monate zum Quartalsende', Mitarbeitendenrollen: 'Admin, Leitung',
    'Bezahlter Urlaub/Richtlinie': 'Urlaub Deutschland', 'Verbleibender Kontostand von Bezahlter Urlaub': 12.5, 'Effektiver Kontostand von Bezahlter Urlaub': 14.5, 'Von Bezahlter Urlaub geplante Tage': 2,
    Überstundenkonto: 0, Überstundenlimit: 'no-limit', Überstundenrichtlinie: FULL_TIME, Arbeitszeitmodellrichtlinie: FULL_TIME, MacBook: 'MacBook Pro 14 (2024)', 'Kreditkarte#2': 'Firmenkarte',
  },
  {
    ...EVERYONE, ...DE, ...pay(5200), ...hours(40),
    'Name (bevorzugt)': 'Malte Brandt', 'Vorname (bürgerlich)': 'Malte', 'Nachname (bürgerlich)': 'Brandt', 'E-Mail': 'malte.brandt@beispiel-software.test',
    ID: 31000002, 'DATEV Personalnummer': 102, Anstellungsart: 'Intern', Beschäftigungsart: 'Festanstellung', Vergütungsart: 'Fixgehalt',
    Standort: 'Mobil', Abteilung: 'Vertrieb', Team: 'Vertrieb Inland', Position: 'Account Executive', 'Führungskraft': 'Henrike Vogel', is_supervisor: 'Ja', Geschlecht: 'Männlich',
    Anstelldatum: '2022-02-01', 'Eintrittsdatum (aktueller Beschäftigungszeitraum)': '2022-02-01', Ersteintrittsdatum: '2020-06-01', 'Enddatum der Probezeit': '2022-07-31', 'Dauer Probezeit': '6 Monate',
    Geburtsdatum: '1991-09-03', Straße: 'Am Markt', Hausnummer: '3a', Postleitzahl: '04109', Ort: 'Leipzig',
    Lohnsteuerklasse: 1, 'Kinderfreibetrag#2': 0, 'Steuerpflichtige Kirchenzugehörigkeit#2': '(Nicht kirchensteuerpflichtig)', 'Verheiratet? (Familienstand)': 'Nein',
    Krankenversicherung: 'AOK Nordost', 'Art der Krankenversicherung': 'Gesetzlich krankenversichert', BIC: 'TESTDEFFXXX', 'Kündigungsfrist': '2 Monate zum Quartalsende',
    'Bezahlter Urlaub/Richtlinie': 'Urlaub Deutschland', 'Verbleibender Kontostand von Bezahlter Urlaub': 7, 'Effektiver Kontostand von Bezahlter Urlaub': 10, 'Von Bezahlter Urlaub geplante Tage': 3,
    Überstundenkonto: 25, Überstundenlimit: 'no-limit', Überstundenrichtlinie: FULL_TIME, Arbeitszeitmodellrichtlinie: FULL_TIME, Mitarbeitendenrollen: 'Admin, Belegschaft, Führung',
  },
  {
    ...EVERYONE, ...DE, ...hours(20),
    'Name (bevorzugt)': 'Tim Albers', 'Vorname (bürgerlich)': 'Tim', 'Nachname (bürgerlich)': 'Albers', 'E-Mail': 'tim.albers@beispiel-software.test',
    ID: 31000003, 'DATEV Personalnummer': 103, Anstellungsart: 'Intern', Beschäftigungsart: 'Werkstudenten', Abrechnungsart: 'Stundenlohn',
    Abteilung: 'Studierende', Position: 'Werkstudent Entwicklung', 'Führungskraft': 'Jakob Lindner', is_supervisor: 'Nein', Geschlecht: 'Männlich',
    Anstelldatum: '2025-10-01', 'Eintrittsdatum (aktueller Beschäftigungszeitraum)': '2025-10-01', Ersteintrittsdatum: '2025-10-01', 'Enddatum der Probezeit': '2026-03-31', 'Dauer Probezeit': '6 Monate',
    Geburtsdatum: '2003-02-17', Straße: 'Uferweg', Hausnummer: '7', Postleitzahl: '20095', Ort: 'Hamburg', 'Studienbescheinigung gültig bis': '2027-03-31',
    Lohnsteuerklasse: 1, 'Kinderfreibetrag#2': 0, 'Steuerpflichtige Kirchenzugehörigkeit#2': '(Nicht kirchensteuerpflichtig)', 'Verheiratet? (Familienstand)': 'Nein',
    Krankenversicherung: 'Debeka', 'Art der Krankenversicherung': 'Privat krankenversichert', Personengruppenschlüssel: '106 - Werkstudenten', 'Haupt- oder Nebenarbeitgeber': 'Hauptarbeitgeber',
    'Beitragsgruppe Krankenversicherung': '0 - kein Beitrag (private KV oder frw. KV als Selbstzahler)', 'Beitragsgruppe Rentenversicherung': '1 - voller Beitrag', 'Beitragsgruppe Arbeitslosenversicherung': '0 - kein Beitrag', 'Beitragsgruppe Pflegeversicherung': '0 - kein Beitrag',
    'Berücksichtigung in der Lohnbuchhaltung': 'Ja', BIC: 'TESTDEFFXXX', 'Kündigungsfrist': '2 Wochen', Mitarbeitendenrollen: 'Belegschaft',
    'Bezahlter Urlaub/Richtlinie': 'Urlaub Studierende', 'Verbleibender Kontostand von Bezahlter Urlaub': 12, 'Effektiver Kontostand von Bezahlter Urlaub': 12,
    Überstundenkonto: 45, Überstundenlimit: 'no-limit', Überstundenrichtlinie: FULL_TIME, Arbeitszeitmodellrichtlinie: STUDENT, 'Onboarding-Vorlagen': 'Studierende', 'Onboarding-Status': 50,
  },
  {
    ...EVERYONE, ...DE, ...SV_GROUPS, ...pay(6800), ...hours(40),
    'Name (bevorzugt)': 'Jakob Lindner', 'Vorname (bürgerlich)': 'Jakob', 'Nachname (bürgerlich)': 'Lindner', 'E-Mail': 'jakob.lindner@beispiel-software.test',
    ID: 31000004, 'DATEV Personalnummer': 104, Anstellungsart: 'Intern', Beschäftigungsart: 'Festanstellung', Vergütungsart: 'Fixgehalt',
    Standort: 'Mobil', Abteilung: 'Entwicklung', Team: 'Plattform', Position: 'Head of Development', 'Führungskraft': 'Henrike Vogel', is_supervisor: 'Ja', Geschlecht: 'Männlich',
    Anstelldatum: '2021-01-01', Geburtsdatum: '1986-11-23', Straße: 'Bahnhofstraße', Hausnummer: '41', Postleitzahl: '50667', Ort: 'Köln',
    Lohnsteuerklasse: 4, 'Kinderfreibetrag#2': 2, 'Steuerpflichtige Kirchenzugehörigkeit#2': 'rk - Römisch-Katholische Kirchensteuer', 'Verheiratet? (Familienstand)': 'Ja',
    Krankenversicherung: 'Techniker Krankenkasse', 'Art der Krankenversicherung': 'Gesetzlich krankenversichert', Personengruppenschlüssel: REGULAR, 'Haupt- oder Nebenarbeitgeber': 'Hauptarbeitgeber',
    BIC: 'TESTDEFFXXX', 'Kündigungsfrist': '2 Monate zum Quartalsende', Mitarbeitendenrollen: 'Admin, Belegschaft, Führung',
    'Bezahlter Urlaub/Richtlinie': 'Urlaub Deutschland', 'Effektiver Kontostand von Bezahlter Urlaub': 1, 'Von Bezahlter Urlaub geplante Tage': 1,
    Überstundenlimit: 'not-tracked', Arbeitszeitmodellrichtlinie: FULL_TIME,
  },
  {
    ...EVERYONE, ...PL, ...pay(4100), ...hours(40),
    'Name (bevorzugt)': 'Agnieszka Nowak', 'Vorname (bürgerlich)': 'Agnieszka', 'Nachname (bürgerlich)': 'Nowak', 'E-Mail': 'agnieszka.nowak@beispiel-software.test',
    ID: 31000005, Anstellungsart: 'Intern', Vergütungsart: 'Fixgehalt', Standort: 'Breslau', Abteilung: 'Kundenservice', Team: 'KS', Position: 'Customer Success Manager',
    'Führungskraft': 'Malte Brandt', is_supervisor: 'Nein', Geschlecht: 'Weiblich', Nationalität: 'Polen', 'Land (Adresse)': 'Polen',
    Anstelldatum: '2023-03-01', 'Eintrittsdatum (aktueller Beschäftigungszeitraum)': '2023-03-01', Ersteintrittsdatum: '2023-03-01',
    Geburtsdatum: '1994-07-08', Straße: 'ulica Długa', Hausnummer: '5', Postleitzahl: '31-147', Ort: 'Kraków',
    'Bezahlter Urlaub/Richtlinie': 'Urlaub Polen', 'Verbleibender Kontostand von Bezahlter Urlaub': 9, 'Effektiver Kontostand von Bezahlter Urlaub': 9,
    Überstundenkonto: 0, Überstundenlimit: 'no-limit', Überstundenrichtlinie: FULL_TIME, Arbeitszeitmodellrichtlinie: FULL_TIME, Mitarbeitendenrollen: 'Belegschaft',
  },
  {
    ...EVERYONE, ...PL, ...hours(40),
    'Name (bevorzugt)': 'Piotr Zieliński', 'Vorname (bürgerlich)': 'Piotr', 'Nachname (bürgerlich)': 'Zieliński', 'E-Mail': 'piotr.zielinski@beispiel-software.test',
    ID: 31000006, Anstellungsart: 'Extern', Standort: 'Breslau', Abteilung: 'Entwicklung', Team: 'Plattform', Position: 'Senior Developer',
    'Führungskraft': 'Jakob Lindner', is_supervisor: 'Nein', Geschlecht: 'Männlich', Anstelldatum: '2024-05-01', 'Eintrittsdatum (aktueller Beschäftigungszeitraum)': '2024-05-01',
    'Bezahlter Urlaub/Richtlinie': 'Urlaub Polen', 'Verbleibender Kontostand von Bezahlter Urlaub': -0.5, 'Effektiver Kontostand von Bezahlter Urlaub': -0.5,
    Überstundenkonto: -8, Überstundenlimit: 'no-limit', Überstundenrichtlinie: FULL_TIME, Arbeitszeitmodellrichtlinie: FULL_TIME,
  },
  {
    ...EVERYONE, ...hours(40),
    'Name (bevorzugt)': 'Lena Hartwig', 'Vorname (bürgerlich)': 'Lena', 'Nachname (bürgerlich)': 'Hartwig', 'E-Mail': 'lena.hartwig@beispiel-software.test',
    ID: 31000007, Anstellungsart: 'Extern', Standort: 'Mobil', Abteilung: 'Vertrieb', Position: 'Freelance Sales Consultant', 'Führungskraft': 'Malte Brandt', is_supervisor: 'Nein',
    Geschlecht: 'Weiblich', Anstelldatum: '2025-01-15', Überstundenkonto: 0, Überstundenlimit: 'no-limit', Überstundenrichtlinie: FULL_TIME, Arbeitszeitmodellrichtlinie: FULL_TIME,
  },
  {
    ...EVERYONE, ...DE, ...SV_GROUPS, ...pay(6000), ...hours(40),
    'Name (bevorzugt)': 'Ole Petersen', 'Vorname (bürgerlich)': 'Ole', 'Nachname (bürgerlich)': 'Petersen', 'E-Mail': 'ole.petersen@beispiel-software.test',
    ID: 31000008, 'DATEV Personalnummer': 105, Anstellungsart: 'Intern', Beschäftigungsart: 'Festanstellung', Abrechnungsart: 'Fixgehalt', Vergütungsart: 'Fixgehalt',
    Standort: 'Mobil', Abteilung: 'Geschäftsleitung', Position: 'Head of Finance', 'Führungskraft': 'Henrike Vogel', is_supervisor: 'Nein', Geschlecht: 'Männlich',
    Anstelldatum: '2020-09-01', 'Enddatum der Probezeit': '2021-02-28', 'Dauer Probezeit': '6 Monate', Geburtsdatum: '1983-03-30', Straße: 'Hafenstraße', Hausnummer: '18', Postleitzahl: '24103', Ort: 'Kiel',
    Lohnsteuerklasse: 1, 'Kinderfreibetrag#2': 0, 'Steuerpflichtige Kirchenzugehörigkeit#2': 'ev - Evangelische Kirchensteuer', 'Verheiratet? (Familienstand)': 'Nein',
    Krankenversicherung: 'DAK-Gesundheit', 'Art der Krankenversicherung': 'Gesetzlich krankenversichert', Personengruppenschlüssel: REGULAR, 'Haupt- oder Nebenarbeitgeber': 'Hauptarbeitgeber',
    BIC: 'TESTDEFFXXX', 'Kündigungsfrist': '2 Monate zum Quartalsende', Mitarbeitendenrollen: 'Belegschaft',
    'Bezahlter Urlaub/Richtlinie': 'Urlaub Deutschland (alt)', 'Verbleibender Kontostand von Bezahlter Urlaub': 1, 'Effektiver Kontostand von Bezahlter Urlaub': 3, 'Von Bezahlter Urlaub geplante Tage': 2,
    Überstundenkonto: 111, Überstundenlimit: 'no-limit', Überstundenrichtlinie: FULL_TIME, Arbeitszeitmodellrichtlinie: FULL_TIME,
  },
]

// --- Identifiers with valid check digits (the payroll app checks them: rules/fields.ts) ---

/** The German tax ID: ten digits and the ISO 7064 MOD 11,10 check digit. */
function taxId(i) {
  const ten = String(6_294_031_572 + i * 7_919_311).slice(0, 10)
  let product = 10
  for (const d of ten) {
    let sum = (Number(d) + product) % 10
    if (sum === 0) sum = 10
    product = (sum * 2) % 11
  }
  return ten + (11 - product === 10 ? 0 : 11 - product)
}

/** The German social security number: area, birth date, birth name's initial, serial (00–49 men, 50–99 women), check digit. */
function svNumber(p, i) {
  const [y, m, d] = p.Geburtsdatum.split('-')
  const serial = String((p.Geschlecht === 'Weiblich' ? 50 : 0) + (i % 40)).padStart(2, '0')
  const letter = p['Nachname (bürgerlich)'].normalize('NFKD').replace(/[^A-Za-z]/g, '')[0].toUpperCase()
  const head = `${String(12 + (i % 50)).padStart(2, '0')}${d}${m}${y.slice(2)}`
  const twelve = [...(head + String(letter.charCodeAt(0) - 64).padStart(2, '0') + serial)].map(Number)
  const weights = [2, 1, 2, 5, 7, 1, 2, 1, 2, 1, 2, 1]
  const total = twelve.reduce((sum, n, k) => sum + Math.floor((n * weights[k]) / 10) + ((n * weights[k]) % 10), 0)
  return `${head}${letter}${serial}${total % 10}`
}

/** A German IBAN of a made-up bank code 12345678, with its two check digits (mod 97); Personio writes it without spaces. */
function iban(i) {
  const bban = `12345678${String(4_000_000_000 + i * 104_729).padStart(10, '0')}`
  let rest = 0
  for (const ch of `${bban}131400`) rest = (rest * 10 + Number(ch)) % 97
  return `DE${String(98 - rest).padStart(2, '0')}${bban}`
}

// Payroll identifiers for the people with a DATEV number, as the export has them only for those.
PEOPLE.forEach((p, i) => {
  if (!p['DATEV Personalnummer']) return
  Object.assign(p, { Steueridentifikationsnummer: taxId(i), Sozialversicherungsnummer: svNumber(p, i), IBAN: iban(i) })
})

// --- The workbook ---

const DATES = new Set(['Anstelldatum', 'Eintrittsdatum (aktueller Beschäftigungszeitraum)', 'Ersteintrittsdatum', 'Enddatum der Probezeit', 'Geburtsdatum', 'Studienbescheinigung gültig bis'])
const escape = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const column = (n) => (n < 26 ? String.fromCharCode(65 + n) : column(Math.floor(n / 26) - 1) + String.fromCharCode(65 + (n % 26)))
const serial = (iso) => (Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) - Date.UTC(1899, 11, 30)) / 86_400_000

/** A cell as Excel keeps it: a number, a date (serial day in a date style), or text. */
function cell(ref, value, date) {
  if (value === '' || value === null || value === undefined) return ''
  if (date) return `<c r="${ref}" s="1"><v>${serial(value)}</v></c>`
  if (typeof value === 'number') return `<c r="${ref}"><v>${value}</v></c>`
  return `<c r="${ref}" t="inlineStr"><is><t>${escape(value)}</t></is></c>`
}

/** The header of each column as a row names it: `#2` for the second column of a header that occurs twice. */
const keys = HEADERS.map((h, c) => (HEADERS.indexOf(h) === c ? h : `${h}#2`))

for (const p of PEOPLE) for (const k of Object.keys(p)) if (!keys.includes(k)) throw new Error(`No column ${k}`)

const header = HEADERS.map((h, c) => cell(`${column(c)}1`, h)).join('')
const rows = PEOPLE.map((p, i) => `<row r="${i + 2}">${keys.map((k, c) => cell(`${column(c)}${i + 2}`, p[k], DATES.has(k))).join('')}</row>`)
const sheet = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1">${header}</row>${rows.join('')}</sheetData></worksheet>`
const xml = (s) => strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${s}`)
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PKG = 'http://schemas.openxmlformats.org/package/2006/relationships'
const files = {
  '[Content_Types].xml': xml(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`),
  '_rels/.rels': xml(`<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
  'xl/workbook.xml': xml(`<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets><sheet name="Employees" sheetId="1" r:id="rId1"/></sheets></workbook>`),
  'xl/_rels/workbook.xml.rels': xml(`<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/></Relationships>`),
  'xl/worksheets/sheet1.xml': xml(sheet),
  'xl/styles.xml': xml(`<styleSheet xmlns="${MAIN}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`),
}
const bytes = zipSync(files, { mtime: new Date('2026-12-14T00:00:00Z') })

const README = `# Synthetic Personio people list

\`personio-people.xlsx\`: 8 made-up people of a made-up software company, in the exact columns of a real Personio
export (German account, Excel, every attribute; 208 columns with their order and duplicates). No real person, address
or number; identifiers carry valid check digits. Written by
\`essentials/hr-core/tests/fixtures/personio-export/make.mjs\`; HR Core, HR Payroll data, HR Leave and HR Time read the
same file.
`

// Tests import the header row and the people; only running the script writes the files.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) for (const app of ['hr-core', 'payroll-data', 'leave', 'time']) {
  const dir = join(ROOT, 'essentials', app, 'tests/fixtures/personio-export')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'personio-people.xlsx'), bytes)
  writeFileSync(join(dir, 'README.md'), README)
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(`personio-people.xlsx: ${PEOPLE.length} people, ${HEADERS.length} columns`)
