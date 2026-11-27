const en = {
  commentOnProperty: 'Comment on a property',
  propertyWithThreads: '{name} ({n})',
  wrapColumn: 'Wrap text',
  groupByProperty: 'Group by this property',
  subItemsCard: 'Card property',
  subItemsOnCard: 'Sub-items: {n}',
  subItemMore: '+{n} more',
  skillDescriptionType: 'Skills: Description',
  skillDescriptionName: 'Description',
  skillDescriptionInstruction: 'Say in one or two sentences what this page is for and when someone should use it, so a person or an assistant can tell at a glance whether it fits what they need.',
}

export type RecordWords = typeof en

const de: RecordWords = {
  commentOnProperty: 'Eigenschaft kommentieren',
  propertyWithThreads: '{name} ({n})',
  wrapColumn: 'Text umbrechen',
  groupByProperty: 'Nach dieser Eigenschaft gruppieren',
  subItemsCard: 'Karteneigenschaft',
  subItemsOnCard: 'Unterelemente: {n}',
  subItemMore: '+{n} weitere',
  skillDescriptionType: 'Skills: Beschreibung',
  skillDescriptionName: 'Beschreibung',
  skillDescriptionInstruction: 'Sage in ein oder zwei Sätzen, wofür diese Seite da ist und wann man sie nutzen sollte, damit eine Person oder ein Assistent auf einen Blick sieht, ob sie passt.',
}

const nb: RecordWords = {
  commentOnProperty: 'Kommenter en egenskap',
  propertyWithThreads: '{name} ({n})',
  wrapColumn: 'Bryt tekst',
  groupByProperty: 'Grupper etter denne egenskapen',
  subItemsCard: 'Kortegenskap',
  subItemsOnCard: 'Underelementer: {n}',
  subItemMore: '+{n} til',
  skillDescriptionType: 'Ferdigheter: Beskrivelse',
  skillDescriptionName: 'Beskrivelse',
  skillDescriptionInstruction: 'Si i én eller to setninger hva denne siden er til og når man bør bruke den, slik at en person eller en assistent ser med en gang om den passer.',
}

const pl: RecordWords = {
  commentOnProperty: 'Skomentuj właściwość',
  propertyWithThreads: '{name} ({n})',
  wrapColumn: 'Zawijaj tekst',
  groupByProperty: 'Grupuj według tej właściwości',
  subItemsCard: 'Właściwość karty',
  subItemsOnCard: 'Podelementy: {n}',
  subItemMore: '+{n} więcej',
  skillDescriptionType: 'Umiejętności: Opis',
  skillDescriptionName: 'Opis',
  skillDescriptionInstruction: 'Powiedz w jednym lub dwóch zdaniach, do czego służy ta strona i kiedy warto z niej skorzystać, aby osoba lub asystent od razu widzieli, czy pasuje.',
}

export const recordWords = { en, de, nb, pl }
