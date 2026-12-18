// What HR Core's imports say about a row, in every language: the dry run and the report show it to the person
// who imports, in their language (the run's), and an undo in the language of the person undoing. `{value}`, `{from}`
// and the like are filled in.

type Labels = { en: string; de: string; pl: string; nb: string }

export const IMPORT_MESSAGES = {
  needsKey: {
    en: 'A new person needs a work email, a personnel number, or first name, last name and date of birth, so a later import finds them again',
    de: 'Eine neue Person braucht eine E-Mail (Arbeit), eine Personalnummer oder Vorname, Nachname und Geburtsdatum, damit ein späterer Import sie wiederfindet',
    pl: 'Nowa osoba potrzebuje e-maila służbowego, numeru kadrowego albo imienia, nazwiska i daty urodzenia, aby późniejszy import ją odnalazł',
    nb: 'En ny person trenger en jobb-e-post, et ansattnummer eller fornavn, etternavn og fødselsdato, slik at en senere import finner dem igjen',
  },
  personSeveral: {
    en: 'Several people in HR Core have this first name, last name and date of birth: give the work email or personnel number',
    de: 'Mehrere Personen in HR Core haben diesen Vornamen, Nachnamen und dieses Geburtsdatum: bitte E-Mail (Arbeit) oder Personalnummer angeben',
    pl: 'Kilka osób w HR Core ma to imię, nazwisko i datę urodzenia: podaj e-mail służbowy lub numer kadrowy',
    nb: 'Flere personer i HR Core har dette fornavnet, etternavnet og denne fødselsdatoen: oppgi jobb-e-post eller ansattnummer',
  },
  needsNames: {
    en: 'A new person needs a first name, a last name and a start',
    de: 'Eine neue Person braucht Vorname, Nachname und Eintritt',
    pl: 'Nowa osoba potrzebuje imienia, nazwiska i daty rozpoczęcia',
    nb: 'En ny person trenger fornavn, etternavn og start',
  },
  inactiveNoExit: {
    en: 'Inactive in the earlier tool, but the file gives no day they left: add the exit date, or leave the row out',
    de: 'Im bisherigen Tool inaktiv, aber die Datei nennt keinen Austrittstag: Austritt ergänzen oder die Zeile weglassen',
    pl: 'Nieaktywna w poprzednim narzędziu, ale plik nie podaje dnia odejścia: uzupełnij koniec zatrudnienia albo pomiń wiersz',
    nb: 'Inaktiv i det tidligere verktøyet, men filen oppgir ingen sluttdato: legg til sluttdatoen, eller utelat raden',
  },
  unknownStatus: {
    en: 'Unknown status “{value}”: active, inactive, onboarding or leave',
    de: 'Unbekannter Status „{value}“: aktiv, inaktiv, Onboarding oder Auszeit',
    pl: 'Nieznany status „{value}”: aktywny, nieaktywny, onboarding lub urlop',
    nb: 'Ukjent status «{value}»: aktiv, inaktiv, onboarding eller permisjon',
  },
  unclearType: {
    en: '“{value}” is neither internal nor external',
    de: '„{value}“ ist weder intern noch extern',
    pl: '„{value}” to ani wewnętrzny, ani zewnętrzny',
    nb: '«{value}» er verken intern eller ekstern',
  },
  notAnAmount: {
    en: 'The salary “{value}” is not an amount, such as 4.500,00 or 4500 EUR',
    de: 'Das Gehalt „{value}“ ist kein Betrag wie 4.500,00 oder 4500 EUR',
    pl: 'Wynagrodzenie „{value}” nie jest kwotą, np. 4.500,00 lub 4500 PLN',
    nb: 'Lønnen «{value}» er ikke et beløp, som 4.500,00 eller 4500 NOK',
  },
  sharesNot100: {
    en: 'The cost centre shares “{value}” do not add up to 100 %',
    de: 'Die Anteile der Kostenstellen „{value}“ ergeben nicht 100 %',
    pl: 'Udziały centrów kosztów „{value}” nie sumują się do 100 %',
    nb: 'Andelene av kostnadsstedene «{value}» blir ikke 100 %',
  },
  countryCode: {
    en: 'The country “{value}” is neither a two-letter ISO code such as DE nor the name of a country',
    de: 'Das Land „{value}“ ist weder ein ISO-Code aus zwei Buchstaben wie DE noch der Name eines Landes',
    pl: 'Kraj „{value}” nie jest ani dwuliterowym kodem ISO, takim jak PL, ani nazwą kraju',
    nb: 'Landet «{value}» er verken en ISO-kode med to bokstaver, som NO, eller navnet på et land',
  },
  birthDate: {
    en: 'The date of birth {value} cannot be right: between 1900 and today',
    de: 'Das Geburtsdatum {value} kann nicht stimmen: zwischen 1900 und heute',
    pl: 'Data urodzenia {value} nie może być prawidłowa: między 1900 a dziś',
    nb: 'Fødselsdatoen {value} kan ikke stemme: mellom 1900 og i dag',
  },
  personalRight: {
    en: 'Gender and date of birth need the personal-details right; leave the columns out',
    de: 'Geschlecht und Geburtsdatum brauchen das Recht für persönliche Daten; lass die Spalten weg',
    pl: 'Płeć i data urodzenia wymagają uprawnienia do danych osobowych; pomiń te kolumny',
    nb: 'Kjønn og fødselsdato krever retten til personopplysninger; utelat kolonnene',
  },
  payRight: {
    en: 'Salaries need the pay right; leave the columns out',
    de: 'Gehälter brauchen das Recht für Vergütung; lass die Spalten weg',
    pl: 'Wynagrodzenia wymagają uprawnienia do wynagrodzeń; pomiń te kolumny',
    nb: 'Lønn krever retten til lønn; utelat kolonnene',
  },
  supervisorSeveral: {
    en: 'Several people of the file are called {value}: name the supervisor by work email',
    de: 'Mehrere Personen der Datei heißen {value}: nenne die Führungskraft mit ihrer E-Mail (Arbeit)',
    pl: 'Kilka osób w pliku nazywa się {value}: podaj przełożonego e-mailem służbowym',
    nb: 'Flere personer i filen heter {value}: oppgi lederen med e-post (jobb)',
  },
  supervisorNobody: {
    en: 'Nobody in the file or in HR Core is {value}: name the supervisor by work email, personnel number or the name of another row',
    de: 'Niemand in der Datei oder in HR Core ist {value}: nenne die Führungskraft mit E-Mail (Arbeit), Personalnummer oder dem Namen einer anderen Zeile',
    pl: 'Nikt w pliku ani w HR Core nie jest {value}: podaj przełożonego e-mailem służbowym, numerem kadrowym lub nazwą z innego wiersza',
    nb: 'Ingen i filen eller i HR Core er {value}: oppgi lederen med e-post (jobb), ansattnummer eller navnet i en annen rad',
  },
  emailTaken: {
    en: 'This work email already belongs to {value}',
    de: 'Diese E-Mail (Arbeit) gehört schon {value}',
    pl: 'Ten e-mail służbowy należy już do {value}',
    nb: 'Denne e-posten (jobb) tilhører allerede {value}',
  },
  numberTaken: {
    en: 'The personnel number {value} is taken in this legal entity',
    de: 'Die Personalnummer {value} ist in dieser Gesellschaft vergeben',
    pl: 'Numer kadrowy {value} jest już zajęty w tym podmiocie',
    nb: 'Ansattnummeret {value} er tatt i denne juridiske enheten',
  },
  nameEntity: {
    en: 'Name the legal entity: the personnel number counts within one',
    de: 'Nenne die Gesellschaft: die Personalnummer gilt innerhalb einer Gesellschaft',
    pl: 'Podaj podmiot prawny: numer kadrowy obowiązuje w ramach jednego podmiotu',
    nb: 'Oppgi den juridiske enheten: ansattnummeret gjelder innenfor én',
  },
  onlyHrCreates: {
    en: 'Only HR of the whole company creates teams and locations; create them first, or leave the column out',
    de: 'Nur HR des ganzen Unternehmens legt Teams und Standorte an; lege sie vorher an oder lass die Spalte weg',
    pl: 'Tylko HR całej firmy tworzy zespoły i lokalizacje; utwórz je najpierw albo pomiń kolumnę',
    nb: 'Bare HR for hele selskapet oppretter team og lokasjoner; opprett dem først, eller utelat kolonnen',
  },
  rehired: {
    en: 'Rehired: a new employment after the one that ended',
    de: 'Wieder eingestellt: eine neue Beschäftigung nach der beendeten',
    pl: 'Ponownie zatrudniona: nowe zatrudnienie po zakończonym',
    nb: 'Ansatt på nytt: et nytt ansettelsesforhold etter det som sluttet',
  },
  supervisorOf: {
    en: 'Also set as supervisor of {value} people written before',
    de: 'Auch als Führungskraft von {value} vorher geschriebenen Personen eingetragen',
    pl: 'Ustawiona też jako przełożony {value} osób zapisanych wcześniej',
    nb: 'Også satt som leder for {value} personer skrevet før',
  },
  notStarted: {
    en: 'Starts later: team, supervisor, location and job of someone not started yet are changed on their page, not by an import',
    de: 'Fängt später an: Team, Führungskraft, Standort und Stelle von jemandem, der noch nicht angefangen hat, werden auf der Personenseite geändert, nicht per Import',
    pl: 'Zaczyna później: zespół, przełożonego, lokalizację i stanowisko osoby, która jeszcze nie zaczęła, zmienia się na jej stronie, nie importem',
    nb: 'Starter senere: team, leder, lokasjon og stilling for noen som ikke har startet ennå, endres på personsiden, ikke med en import',
  },
  rehireStays: {
    en: 'A rehire stays: end the new employment in HR Core if it was wrong',
    de: 'Eine Wiedereinstellung bleibt: beende die neue Beschäftigung in HR Core, wenn sie falsch war',
    pl: 'Ponowne zatrudnienie zostaje: zakończ nowe zatrudnienie w HR Core, jeśli było błędne',
    nb: 'En ny ansettelse blir stående: avslutt det nye ansettelsesforholdet i HR Core hvis det var feil',
  },
  // Every target
  importOnlyHr: {
    en: 'Only HR imports here: workspace admins, people with the HR role of HR Core, and HR teams with the import right',
    de: 'Hier importiert nur HR: Admins des Workspace, Personen mit der HR-Rolle von HR Core und HR-Teams mit dem Recht für Importe',
    pl: 'Importuje tu tylko HR: administratorzy przestrzeni roboczej, osoby z rolą HR w HR Core i zespoły HR z uprawnieniem do importu',
    nb: 'Bare HR importerer her: administratorer for arbeidsområdet, personer med HR-rollen i HR Core og HR-team med retten til import',
  },
  importRight: {
    en: 'Only HR with the import right for this legal entity, location and team imports this row',
    de: 'Diese Zeile importiert nur HR mit dem Recht für Importe für diese Gesellschaft, diesen Standort und dieses Team',
    pl: 'Ten wiersz importuje tylko HR z uprawnieniem do importu dla tego podmiotu prawnego, lokalizacji i zespołu',
    nb: 'Bare HR med retten til import for denne juridiske enheten, lokasjonen og teamet importerer denne raden',
  },
  noRunningEmployment: {
    en: 'Only HR of the whole company changes someone without a running employment',
    de: 'Jemanden ohne laufende Beschäftigung ändert nur HR des ganzen Unternehmens',
    pl: 'Osobę bez trwającego zatrudnienia zmienia tylko HR całej firmy',
    nb: 'Bare HR for hele selskapet endrer noen uten et løpende ansettelsesforhold',
  },
  deletionRightPeople: {
    en: 'Only HR with the deletion right undoes an import of people',
    de: 'Einen Import von Personen macht nur HR mit dem Recht zum Löschen rückgängig',
    pl: 'Import osób cofa tylko HR z uprawnieniem do usuwania',
    nb: 'Bare HR med retten til sletting angrer en import av personer',
  },
  orgWaits: {
    en: 'The org change waits for approval, as the legal entity asks',
    de: 'Die organisatorische Änderung wartet auf Freigabe, wie die Gesellschaft es verlangt',
    pl: 'Zmiana organizacyjna czeka na zatwierdzenie, zgodnie z wymogiem podmiotu prawnego',
    nb: 'Organisasjonsendringen venter på godkjenning, slik den juridiske enheten krever',
  },
  // Teams and locations
  teamsOnlyHr: {
    en: 'Only HR of the whole company imports teams',
    de: 'Teams importiert nur HR des ganzen Unternehmens',
    pl: 'Zespoły importuje tylko HR całej firmy',
    nb: 'Bare HR for hele selskapet importerer team',
  },
  teamName: {
    en: 'A team needs a name',
    de: 'Ein Team braucht einen Namen',
    pl: 'Zespół potrzebuje nazwy',
    nb: 'Et team trenger et navn',
  },
  locationsOnlyHr: {
    en: 'Only HR of the whole company imports locations',
    de: 'Standorte importiert nur HR des ganzen Unternehmens',
    pl: 'Lokalizacje importuje tylko HR całej firmy',
    nb: 'Bare HR for hele selskapet importerer lokasjoner',
  },
  locationName: {
    en: 'A location needs a name',
    de: 'Ein Standort braucht einen Namen',
    pl: 'Lokalizacja potrzebuje nazwy',
    nb: 'En lokasjon trenger et navn',
  },
  // Rows about someone HR Core knows: org history, working time, pay, pay components, documents
  numberSeveral: {
    en: 'Personnel number {value} exists in several legal entities: please give the legal entity',
    de: 'Personalnummer {value} gibt es in mehreren Gesellschaften: bitte die Gesellschaft angeben',
    pl: 'Numer kadrowy {value} występuje w kilku podmiotach prawnych: podaj podmiot prawny',
    nb: 'Ansattnummer {value} finnes i flere juridiske enheter: oppgi den juridiske enheten',
  },
  personNotInEntity: {
    en: 'Nobody in this legal entity has this personnel number',
    de: 'In dieser Gesellschaft hat niemand diese Personalnummer',
    pl: 'W tym podmiocie prawnym nikt nie ma tego numeru kadrowego',
    nb: 'Ingen i denne juridiske enheten har dette ansattnummeret',
  },
  personMissing: {
    en: 'The row names nobody: give a work email, a personnel number, or first name, last name and date of birth',
    de: 'Die Zeile nennt keine Person: E-Mail (Arbeit), Personalnummer oder Vorname, Nachname und Geburtsdatum angeben',
    pl: 'Wiersz nie wskazuje osoby: podaj e-mail służbowy, numer kadrowy albo imię, nazwisko i datę urodzenia',
    nb: 'Raden nevner ingen: oppgi jobb-e-post, ansattnummer eller fornavn, etternavn og fødselsdato',
  },
  nameBoth: {
    en: 'First and last name go together, with the date of birth',
    de: 'Vorname und Nachname gehören zusammen, mit dem Geburtsdatum',
    pl: 'Imię i nazwisko podaje się razem, z datą urodzenia',
    nb: 'Fornavn og etternavn hører sammen, med fødselsdatoen',
  },
  nameNeedsBirth: {
    en: 'A name alone is not enough: please give the date of birth, personnel number or email',
    de: 'Name allein reicht nicht: bitte Geburtsdatum, Personalnummer oder E-Mail angeben',
    pl: 'Samo imię i nazwisko nie wystarczy: podaj datę urodzenia, numer kadrowy lub e-mail',
    nb: 'Navnet alene er ikke nok: oppgi fødselsdato, ansattnummer eller e-post',
  },
  nameNoRight: {
    en: 'Finding people by name and date of birth needs the personal-details right: please give the personnel number or email',
    de: 'Personen nach Name und Geburtsdatum finden braucht das Recht für persönliche Daten: bitte Personalnummer oder E-Mail angeben',
    pl: 'Wyszukiwanie osób po imieniu, nazwisku i dacie urodzenia wymaga uprawnienia do danych osobowych: podaj numer kadrowy lub e-mail',
    nb: 'Å finne personer etter navn og fødselsdato krever retten til personopplysninger: oppgi ansattnummer eller e-post',
  },
  nameNobody: {
    en: 'Nobody in HR Core has this first name, last name and date of birth',
    de: 'Niemand in HR Core hat diesen Vornamen, Nachnamen und dieses Geburtsdatum',
    pl: 'Nikt w HR Core nie ma tego imienia, nazwiska i daty urodzenia',
    nb: 'Ingen i HR Core har dette fornavnet, etternavnet og denne fødselsdatoen',
  },
  severalEmployments: {
    en: 'This person has several employments on this day: please give the legal entity',
    de: 'Diese Person hat an diesem Tag mehrere Beschäftigungen: bitte die Gesellschaft angeben',
    pl: 'Ta osoba ma tego dnia kilka zatrudnień: podaj podmiot prawny',
    nb: 'Denne personen har flere arbeidsforhold denne dagen: oppgi den juridiske enheten',
  },
  unknownPerson: {
    en: 'Nobody in HR Core has this work email or personnel number; import the people first',
    de: 'Niemand in HR Core hat diese E-Mail (Arbeit) oder Personalnummer; importiere zuerst die Personen',
    pl: 'Nikt w HR Core nie ma tego e-maila służbowego ani numeru kadrowego; najpierw zaimportuj osoby',
    nb: 'Ingen i HR Core har denne e-posten (jobb) eller dette ansattnummeret; importer personene først',
  },
  noEmployment: {
    en: 'This person has no employment with that legal entity',
    de: 'Diese Person hat keine Beschäftigung bei dieser Gesellschaft',
    pl: 'Ta osoba nie ma zatrudnienia w tym podmiocie prawnym',
    nb: 'Denne personen har ikke noe ansettelsesforhold i den juridiske enheten',
  },
  needsValidFrom: {
    en: 'Each row needs the date it is valid from',
    de: 'Jede Zeile braucht das Datum, ab dem sie gilt',
    pl: 'Każdy wiersz potrzebuje daty, od której obowiązuje',
    nb: 'Hver rad trenger datoen den gjelder fra',
  },
  outsideEmployment: {
    en: 'The date lies outside the employment: between {from} and {to}',
    de: 'Das Datum liegt außerhalb der Beschäftigung: zwischen {from} und {to}',
    pl: 'Data wykracza poza zatrudnienie: między {from} a {to}',
    nb: 'Datoen ligger utenfor ansettelsesforholdet: mellom {from} og {to}',
  },
  outsideEmploymentOpen: {
    en: 'The date lies outside the employment: from {from} on',
    de: 'Das Datum liegt außerhalb der Beschäftigung: ab {from}',
    pl: 'Data wykracza poza zatrudnienie: od {from}',
    nb: 'Datoen ligger utenfor ansettelsesforholdet: fra {from}',
  },
  changePlanned: {
    en: 'A change is already planned for {value}: cancel it first, or change it from another day',
    de: 'Für den {value} ist schon eine Änderung geplant: storniere sie zuerst oder ändere ab einem anderen Tag',
    pl: 'Na {value} zaplanowano już zmianę: najpierw ją anuluj albo wprowadź zmianę od innego dnia',
    nb: 'En endring er allerede planlagt for {value}: avbryt den først, eller endre fra en annen dag',
  },
  waitsApproval: {
    en: 'Sent for approval, as the legal entity asks; it takes effect once approved',
    de: 'Zur Freigabe geschickt, wie die Gesellschaft es verlangt; sie gilt, sobald sie freigegeben ist',
    pl: 'Wysłano do zatwierdzenia, zgodnie z wymogiem podmiotu prawnego; obowiązuje po zatwierdzeniu',
    nb: 'Sendt til godkjenning, slik den juridiske enheten krever; den gjelder når den er godkjent',
  },
  hoursOrTemplate: {
    en: 'Give the hours of the weekdays or a working-time template',
    de: 'Gib die Stunden der Wochentage oder ein Arbeitszeitmodell an',
    pl: 'Podaj godziny w dniach tygodnia albo wzorzec czasu pracy',
    nb: 'Oppgi timene for ukedagene eller en arbeidstidsmal',
  },
  payAmount: {
    en: 'Each pay row needs the amount',
    de: 'Jede Zeile zur Vergütung braucht den Betrag',
    pl: 'Każdy wiersz wynagrodzenia potrzebuje kwoty',
    nb: 'Hver lønnsrad trenger beløpet',
  },
  payRowRight: {
    en: 'Pay rows need the pay right for this person',
    de: 'Zeilen zur Vergütung brauchen das Recht für Vergütung für diese Person',
    pl: 'Wiersze wynagrodzenia wymagają uprawnienia do wynagrodzeń tej osoby',
    nb: 'Lønnsrader krever retten til lønn for denne personen',
  },
  componentDay: {
    en: 'Each row needs the day the component starts or is paid',
    de: 'Jede Zeile braucht den Tag, an dem der Bestandteil beginnt oder ausgezahlt wird',
    pl: 'Każdy wiersz potrzebuje dnia, w którym składnik się zaczyna lub jest wypłacany',
    nb: 'Hver rad trenger dagen komponenten starter eller utbetales',
  },
  amountOrPercent: {
    en: 'Each row gives an amount or a percent of base pay, not both',
    de: 'Jede Zeile nennt einen Betrag oder einen Prozentsatz des Grundgehalts, nicht beides',
    pl: 'Każdy wiersz podaje kwotę albo procent wynagrodzenia zasadniczego, nie oba',
    nb: 'Hver rad oppgir et beløp eller en prosent av grunnlønnen, ikke begge',
  },
  fileNamed: {
    en: 'Each row names a file uploaded with the list',
    de: 'Jede Zeile nennt eine Datei, die mit der Liste hochgeladen wurde',
    pl: 'Każdy wiersz podaje plik przesłany razem z listą',
    nb: 'Hver rad oppgir en fil som ble lastet opp med listen',
  },
  categoryNamed: {
    en: 'Each row names a category of the personnel file',
    de: 'Jede Zeile nennt eine Kategorie der Personalakte',
    pl: 'Każdy wiersz podaje kategorię akt osobowych',
    nb: 'Hver rad oppgir en kategori i personalmappen',
  },
  categoryArchived: {
    en: 'This category takes no new documents',
    de: 'Diese Kategorie nimmt keine neuen Dokumente auf',
    pl: 'Ta kategoria nie przyjmuje nowych dokumentów',
    nb: 'Denne kategorien tar ikke imot nye dokumenter',
  },
  healthRight: {
    en: 'Health documents need the personal-details right',
    de: 'Gesundheitsdokumente brauchen das Recht für persönliche Daten',
    pl: 'Dokumenty zdrowotne wymagają uprawnienia do danych osobowych',
    nb: 'Helsedokumenter krever retten til personopplysninger',
  },
  // Undo of dated rows, pay components and documents
  deletionPayRight: {
    en: 'Only HR with the deletion and the pay right undoes pay components',
    de: 'Bestandteile der Vergütung macht nur HR mit dem Recht zum Löschen und dem Recht für Vergütung rückgängig',
    pl: 'Składniki wynagrodzenia cofa tylko HR z uprawnieniem do usuwania i do wynagrodzeń',
    nb: 'Bare HR med retten til sletting og retten til lønn angrer lønnskomponenter',
  },
  deletionRightEntries: {
    en: 'Only HR with the deletion right (and for pay the pay right) undoes these entries',
    de: 'Diese Einträge macht nur HR mit dem Recht zum Löschen (und bei Vergütung dem Recht für Vergütung) rückgängig',
    pl: 'Te wpisy cofa tylko HR z uprawnieniem do usuwania (a przy wynagrodzeniu z uprawnieniem do wynagrodzeń)',
    nb: 'Bare HR med retten til sletting (og for lønn retten til lønn) angrer disse oppføringene',
  },
  employmentGone: {
    en: 'The employment of this entry is no longer there',
    de: 'Die Beschäftigung dieses Eintrags gibt es nicht mehr',
    pl: 'Zatrudnienie tego wpisu już nie istnieje',
    nb: 'Ansettelsesforholdet til denne oppføringen finnes ikke lenger',
  },
} satisfies Record<string, Labels>

export type ImportMessage = keyof typeof IMPORT_MESSAGES

/** Words in a language (else English). */
export function labelIn(labels: Labels, language: string): string {
  return labels[language.toLowerCase().split(/[-_]/)[0] as keyof Labels] ?? labels.en
}

/** A message in a language (else English), with `{value}` (or each `{name}` of an object) filled in. */
export function importMessage(language: string, key: ImportMessage, value?: string | number | Record<string, string | number>): string {
  const text = labelIn(IMPORT_MESSAGES[key], language)
  if (value === undefined) return text
  const values: Record<string, string | number> = typeof value === 'object' ? value : { value }
  return text.replace(/\{(\w+)\}/g, (all, name: string) => (name in values ? String(values[name]) : all))
}
