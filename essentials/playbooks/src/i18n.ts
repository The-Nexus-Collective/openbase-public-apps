import { useShellContext } from '@openbase/app-sdk/ui'

const en = {
  cockpit: 'Cockpit',
  markets: 'Markets',
  messages: 'Messaging',
  budgets: 'Budgets',
  reviews: 'Council',
  settings: 'Permissions',
  cockpitSub: 'Target markets, active messaging angles and channel return',
  marketsSub: 'Countries, legal contact basis, ICP and inbound SLAs',
  messagesSub: 'Hypotheses, proof-backed claims and real conversion rates',
  budgetsSub: 'Planned and approved capital per market and channel',
  reviewsSub: 'Weekly GTM council decisions and learnings',
  settingsSub: 'Grant OpenGTM apps background read and outcome permissions',
  newMarket: 'New market',
  newMessage: 'New angle',
  newBudget: 'Set budget',
  newReview: 'Log weekly review',
  save: 'Save',
  saved: 'Saved',
  noMarkets: 'No markets configured yet',
  noMessages: 'No messaging angles yet',
  noBudgets: 'No channel budgets yet',
  noReviews: 'No weekly council notes yet',
}

const de: typeof en = {
  cockpit: 'Cockpit',
  markets: 'Märkte',
  messages: 'Botschaften',
  budgets: 'Budgets',
  reviews: 'Wochenrat',
  settings: 'Freigaben',
  cockpitSub: 'Zielmärkte, aktive Botschaften und Kanal-Erfolg',
  marketsSub: 'Länder, Rechtsgrundlage, ICP und Antwort-SLAs',
  messagesSub: 'Hypothesen, belegte Aussagen und echte Konversionsraten',
  budgetsSub: 'Geplantes und freigegebenes Budget pro Markt und Kanal',
  reviewsSub: 'Entscheidungen und Learnings des wöchentlichen GTM-Rats',
  settingsSub: 'OpenGTM-Modulen Hintergrund-Zugriff gewähren',
  newMarket: 'Neuer Markt',
  newMessage: 'Neue Botschaft',
  newBudget: 'Budget setzen',
  newReview: 'Wochenrat erfassen',
  save: 'Speichern',
  saved: 'Gespeichert',
  noMarkets: 'Noch keine Märkte angelegt',
  noMessages: 'Noch keine Botschaften angelegt',
  noBudgets: 'Noch keine Kanalbudgets angelegt',
  noReviews: 'Noch keine Wochenrats-Protokolle',
}

const pl: typeof en = {
  cockpit: 'Kokpit',
  markets: 'Rynki',
  messages: 'Przekazy',
  budgets: 'Budżety',
  reviews: 'Rada GTM',
  settings: 'Uprawnienia',
  cockpitSub: 'Rynki docelowe, aktywne przekazy i wyniki kanałów',
  marketsSub: 'Kraje, podstawa prawna kontaktu, ICP i SLA',
  messagesSub: 'Hipotezy, argumenty i rzeczywista konwersja',
  budgetsSub: 'Planowane i zatwierdzone budżety kanałów',
  reviewsSub: 'Cotygodniowe decyzje i wnioski zespołu GTM',
  settingsSub: 'Uprawnienia w tle dla aplikacji pakietu OpenGTM',
  newMarket: 'Nowy rynek',
  newMessage: 'Nowy przekaz',
  newBudget: 'Ustaw budżet',
  newReview: 'Zapisz przegląd',
  save: 'Zapisz',
  saved: 'Zapisano',
  noMarkets: 'Brak skonfigurowanych rynków',
  noMessages: 'Brak przekazów',
  noBudgets: 'Brak budżetów',
  noReviews: 'Brak notatek z przeglądów',
}

const nb: typeof en = {
  cockpit: 'Oversikt',
  markets: 'Markeder',
  messages: 'Budskap',
  budgets: 'Budsjetter',
  reviews: 'Ukeråd',
  settings: 'Tilganger',
  cockpitSub: 'Målmarkeder, aktive budskap og kanalresultater',
  marketsSub: 'Land, behandlingsgrunnlag, ICP og svarfrister',
  messagesSub: 'Hypoteser, dokumenterte påstander og konvertering',
  budgetsSub: 'Planlagte og godkjente budsjetter per marked og kanal',
  reviewsSub: 'Ukentlige GTM-beslutninger og læring',
  settingsSub: 'Gi OpenGTM-apper bakgrunnstilgang',
  newMarket: 'Nytt marked',
  newMessage: 'Nytt budskap',
  newBudget: 'Sett budsjett',
  newReview: 'Loggfør ukeråd',
  save: 'Lagre',
  saved: 'Lagret',
  noMarkets: 'Ingen markeder ennå',
  noMessages: 'Ingen budskap ennå',
  noBudgets: 'Ingen kanalbudsjetter ennå',
  noReviews: 'Ingen ukerådsnotater ennå',
}

const ALL = { en, de, pl, nb } as const

export function useStrings(): typeof en {
  const { locale } = useShellContext()
  const key = (locale?.slice(0, 2) ?? 'en') as keyof typeof ALL
  return ALL[key] ?? en
}

export function titles(key: keyof typeof en) {
  return { en: en[key], de: de[key], pl: pl[key], nb: nb[key] }
}
