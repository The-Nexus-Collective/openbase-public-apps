import { useShellContext } from '@openbase/app-sdk/ui'

const en = {
  queue: 'Queue',
  leads: 'Leads',
  accounts: 'Accounts',
  deals: 'Deals',
  policies: 'Guardrails',
  queueSub: 'Unified approval queue across channels, hot signaled accounts and active deals',
  leadsSub: 'Deduplicated contacts, transparent scoring reasons, touch history and global suppressions',
  accountsSub: 'Target companies, derived signal intent scores and buying-committee roles',
  dealsSub: 'Active opportunities with revocable external Deal Room links',
  policiesSub: 'Per-channel approval levels, daily caps, workspace suppressions and app permissions',
  saved: 'Saved',
}

const de: typeof en = {
  queue: 'Warteschlange',
  leads: 'Leads',
  accounts: 'Accounts',
  deals: 'Deals',
  policies: 'Leitplanken',
  queueSub: 'Zentrale Freigabe über alle Kanäle, aktive Kaufsignale und offene Deals',
  leadsSub: 'Deduplizierte Kontakte, nachvollziehbares Scoring, Kontaktjournal und globale Sperrliste',
  accountsSub: 'Zielunternehmen, abgeleitete Intent-Scores und Rollen im Buying Committee',
  dealsSub: 'Aktive Verkaufschancen mit widerrufbaren externen Deal-Room-Links',
  policiesSub: 'Vertrauensstufen je Kanal, Tageslimits, globale Sperrliste und App-Freigaben',
  saved: 'Gespeichert',
}

const pl: typeof en = {
  queue: 'Kolejka',
  leads: 'Leady',
  accounts: 'Konta',
  deals: 'Szanse',
  policies: 'Zasady',
  queueSub: 'Wspólna kolejka akceptacji we wszystkich kanałach, gorące konta i otwarte szanse',
  leadsSub: 'Zdeduplikowane kontakty, przejrzyste powody punktacji, historia kontaktów i wykluczenia',
  accountsSub: 'Firmy docelowe, wynik intencji z sygnałów i komitet zakupowy',
  dealsSub: 'Aktywne szanse sprzedaży z odwoływalnymi linkami do Deal Roomu',
  policiesSub: 'Zasady akceptacji na kanał, limity dzienne, wykluczenia i uprawnienia aplikacji',
  saved: 'Zapisano',
}

const nb: typeof en = {
  queue: 'Kø',
  leads: 'Leads',
  accounts: 'Kontoer',
  deals: 'Avtaler',
  policies: 'Rammer',
  queueSub: 'Samlet godkjenningskø på tvers av kanaler, kontoer med kjøpssignaler og åpne avtaler',
  leadsSub: 'Dedupliserte kontakter, forklarbar poengsum, kontakthistorikk og globale blokkeringer',
  accountsSub: 'Målbedrifter, utledet intensjonsscore og roller i innkjøpsgruppen',
  dealsSub: 'Aktive salgsmuligheter med tilbakekallbare Deal Room-lenker',
  policiesSub: 'Godkjenningsnivå per kanal, daglige tak, globale blokkeringer og apptilganger',
  saved: 'Lagret',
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
