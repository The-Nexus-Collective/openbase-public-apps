import type { Locale } from './catalog'

type MailStrings = {
  button: string
  personalSubject: string
  personalSubjectFrom: string
  personalBody: string
  personalBodyNamed: string
  personalFooter: string
  someone: string
  campaignSubject: string
  campaignBody: string
  campaignFooter: string
  unsubscribe: string
  test: string
}

const DE: MailStrings = {
  button: 'Karte öffnen',
  personalSubject: 'Jemand denkt an dich',
  personalSubjectFrom: '{SENDER} hat dir eine Karte geschickt',
  personalBody: 'Hallo,\n\nfür dich ist eine Karte angekommen.',
  personalBodyNamed: 'Hallo {NAME},\n\nfür dich ist eine Karte angekommen.',
  personalFooter: 'Diese Karte hat {SENDER} für dich gestaltet.',
  someone: 'jemand',
  campaignSubject: 'Ein persönlicher Gruß von uns',
  campaignBody: 'Hallo {FIRST_NAME},\n\nwir haben eine Karte für Sie gestaltet. Öffnen Sie sie mit einem Klick.',
  campaignFooter: 'Sie erhalten diese Mail von {SENDER}.',
  unsubscribe: 'Keine weiteren Karten per Mail erhalten',
  test: '[Test]',
}

const EN: MailStrings = {
  button: 'Open your card',
  personalSubject: 'Someone is thinking of you',
  personalSubjectFrom: '{SENDER} sent you a card',
  personalBody: 'Hello,\n\na card has arrived for you.',
  personalBodyNamed: 'Hello {NAME},\n\na card has arrived for you.',
  personalFooter: '{SENDER} made this card for you.',
  someone: 'someone',
  campaignSubject: 'A personal greeting from us',
  campaignBody: 'Hello {FIRST_NAME},\n\nwe made a card for you. Open it with one click.',
  campaignFooter: 'You get this mail from {SENDER}.',
  unsubscribe: 'Get no more cards by mail',
  test: '[Test]',
}

const PL: MailStrings = {
  ...EN,
  button: 'Otwórz kartkę',
  personalSubject: 'Ktoś o Tobie myśli',
  personalSubjectFrom: '{SENDER} wysłał(a) Ci kartkę',
  personalBody: 'Cześć,\n\nprzyszła do Ciebie kartka.',
  personalBodyNamed: 'Cześć {NAME},\n\nprzyszła do Ciebie kartka.',
  personalFooter: '{SENDER} przygotował(a) tę kartkę dla Ciebie.',
  someone: 'ktoś',
  campaignSubject: 'Osobiste pozdrowienia od nas',
  campaignBody: 'Dzień dobry {FIRST_NAME},\n\nprzygotowaliśmy dla Ciebie kartkę. Otwórz ją jednym kliknięciem.',
  campaignFooter: 'Otrzymujesz tę wiadomość od {SENDER}.',
  unsubscribe: 'Nie chcę więcej kartek e-mailem',
}

const NB: MailStrings = {
  ...EN,
  button: 'Åpne kortet',
  personalSubject: 'Noen tenker på deg',
  personalSubjectFrom: '{SENDER} har sendt deg et kort',
  personalBody: 'Hei,\n\ndet har kommet et kort til deg.',
  personalBodyNamed: 'Hei {NAME},\n\ndet har kommet et kort til deg.',
  personalFooter: '{SENDER} har laget dette kortet til deg.',
  someone: 'noen',
  campaignSubject: 'En personlig hilsen fra oss',
  campaignBody: 'Hei {FIRST_NAME},\n\nvi har laget et kort til deg. Åpne det med ett klikk.',
  campaignFooter: 'Du får denne e-posten fra {SENDER}.',
  unsubscribe: 'Ikke få flere kort på e-post',
}

const ALL: Record<Locale, MailStrings> = { de: DE, en: EN, pl: PL, nb: NB }

export function mailStrings(locale: Locale): MailStrings {
  return ALL[locale] ?? DE
}
