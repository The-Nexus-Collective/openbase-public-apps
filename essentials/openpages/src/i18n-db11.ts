const en = {
  unmatchedValues: 'Not matched: {n}',
  unmatchedTitle: 'Not matched in {name}',
  unmatchedPeople: 'Values that matched no one in the workspace were left out ({n}):',
  unmatchedRows: 'Values that matched no row of the linked database were left out ({n}):',
  unmatchedDone: 'Put away',
  changeIntoPeople: 'Names and e-mail addresses become the people of the workspace they match; only admins match by e-mail address. What matches no one is listed afterwards.',
  changeIntoRelation: 'Titles become links to the rows of the chosen database with the same title. What matches no row is listed afterwards.',
  membersPublishOffConfirm: "Turn off publishing for members? Members' pages come off the web, their forms stop taking answers from people outside the workspace and their share links end, at once. Admins' pages, forms and links stay. A share link on a page you may not change stays until someone who may change that page ends it.",
  membersPublishOff: 'Turn off',
}

export type DbWords = typeof en

const de: DbWords = {
  unmatchedValues: 'Nicht zugeordnet: {n}',
  unmatchedTitle: 'Nicht zugeordnet in {name}',
  unmatchedPeople: 'Werte, die zu niemandem im Workspace passten, fielen weg ({n}):',
  unmatchedRows: 'Werte, die zu keiner Zeile der verknüpften Datenbank passten, fielen weg ({n}):',
  unmatchedDone: 'Weglegen',
  changeIntoPeople: 'Namen und E-Mail-Adressen werden zu den Personen des Workspace, zu denen sie passen; nur Admins ordnen nach E-Mail-Adresse zu. Was zu niemandem passt, wird danach aufgelistet.',
  changeIntoRelation: 'Titel werden zu Verknüpfungen mit den Zeilen der gewählten Datenbank mit demselben Titel. Was zu keiner Zeile passt, wird danach aufgelistet.',
  membersPublishOffConfirm: 'Veröffentlichen für Mitglieder ausschalten? Die Seiten der Mitglieder gehen sofort aus dem Web, ihre Formulare nehmen keine Antworten mehr von Personen außerhalb des Workspace an und ihre Links enden. Seiten, Formulare und Links von Admins bleiben. Ein Link auf einer Seite, die du nicht ändern darfst, bleibt, bis ihn jemand beendet, der diese Seite ändern darf.',
  membersPublishOff: 'Ausschalten',
}

const nb: DbWords = {
  unmatchedValues: 'Ikke matchet: {n}',
  unmatchedTitle: 'Ikke matchet i {name}',
  unmatchedPeople: 'Verdier som ikke passet med noen i arbeidsområdet, ble utelatt ({n}):',
  unmatchedRows: 'Verdier som ikke passet med noen rad i den koblede databasen, ble utelatt ({n}):',
  unmatchedDone: 'Legg bort',
  changeIntoPeople: 'Navn og e-postadresser blir personene i arbeidsområdet de passer med; bare administratorer matcher på e-postadresse. Det som ikke passer med noen, vises etterpå.',
  changeIntoRelation: 'Titler blir koblinger til radene i den valgte databasen med samme tittel. Det som ikke passer med noen rad, vises etterpå.',
  membersPublishOffConfirm: 'Slå av publisering for medlemmer? Sidene til medlemmene tas av nettet, skjemaene deres slutter å ta imot svar fra folk utenfor arbeidsområdet og lenkene deres avsluttes, med en gang. Sider, skjemaer og lenker fra administratorer blir værende. En lenke på en side du ikke kan endre, blir værende til noen som kan endre siden, avslutter den.',
  membersPublishOff: 'Slå av',
}

const pl: DbWords = {
  unmatchedValues: 'Bez dopasowania: {n}',
  unmatchedTitle: 'Bez dopasowania w {name}',
  unmatchedPeople: 'Wartości, które nie pasowały do nikogo w obszarze roboczym, pominięto ({n}):',
  unmatchedRows: 'Wartości, które nie pasowały do żadnego wiersza połączonej bazy danych, pominięto ({n}):',
  unmatchedDone: 'Odłóż',
  changeIntoPeople: 'Imiona i adresy e-mail stają się osobami z obszaru roboczego, do których pasują; tylko administratorzy dopasowują po adresie e-mail. To, co nie pasuje do nikogo, zostanie potem wypisane.',
  changeIntoRelation: 'Tytuły stają się linkami do wierszy wybranej bazy danych o tym samym tytule. To, co nie pasuje do żadnego wiersza, zostanie potem wypisane.',
  membersPublishOffConfirm: 'Wyłączyć publikowanie dla członków? Strony członków od razu znikają z sieci, ich formularze przestają przyjmować odpowiedzi od osób spoza obszaru roboczego, a ich linki wygasają. Strony, formularze i linki administratorów zostają. Link na stronie, której nie możesz zmieniać, zostaje, dopóki nie zakończy go ktoś, kto może tę stronę zmieniać.',
  membersPublishOff: 'Wyłącz',
}

export const dbWords = { en, de, nb, pl }
