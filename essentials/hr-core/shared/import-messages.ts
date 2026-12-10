// What the people import says about a row, in every language: the dry run and the report show it to the person
// who imports, in their language (the run's). `{name}` and the like are filled in.

type Labels = { en: string; de: string; pl: string; nb: string }

export const IMPORT_MESSAGES = {
  needsKey: {
    en: 'A new person needs a work email or a personnel number, so a later import finds them again',
    de: 'Eine neue Person braucht eine E-Mail (Arbeit) oder eine Personalnummer, damit ein späterer Import sie wiederfindet',
    pl: 'Nowa osoba potrzebuje e-maila służbowego lub numeru kadrowego, aby późniejszy import ją odnalazł',
    nb: 'En ny person trenger e-post (jobb) eller ansattnummer, så en senere import finner dem igjen',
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
} satisfies Record<string, Labels>

export type ImportMessage = keyof typeof IMPORT_MESSAGES

/** A message in a language (else English), with `{value}` filled in. */
export function importMessage(language: string, key: ImportMessage, value?: string | number): string {
  const labels: Labels = IMPORT_MESSAGES[key]
  const lang = language.toLowerCase().split(/[-_]/)[0] as keyof Labels
  const text = labels[lang] ?? labels.en
  return value === undefined ? text : text.replace('{value}', String(value))
}
