import { useShellContext } from '@openbase/app-sdk/ui'

const en = {
  overview: 'Overview',
  sequences: 'Sequences',
  pool: 'Mailbox Pool',
  settings: 'InboxKit',
  overviewSub: 'Deliverability health, remaining daily send capacity and sequence reply rates',
  sequencesSub: '1:1 dossier-grounded email sequences coupled to Playbooks and Pipeline',
  poolSub: 'Isolated Google, Microsoft and Azure outbound domains and Account Manager mailboxes',
  settingsSub: 'InboxKit API control plane, HTTPS origins and RFC-8058 webhooks',
  saved: 'Saved',
}

const de: typeof en = {
  overview: 'Übersicht',
  sequences: 'Sequenzen',
  pool: 'Postfach-Pool',
  settings: 'InboxKit',
  overviewSub: 'Zustellbarkeit, verbleibendes Tageskontingent und Antwortraten',
  sequencesSub: '1:1-E-Mail-Sequenzen gekoppelt an Playbooks und Pipeline',
  poolSub: 'Isolierte Google-, Microsoft- und Azure-Domains sowie AM-Postfächer',
  settingsSub: 'InboxKit-API, HTTPS-Freigaben und RFC-8058-Webhooks',
  saved: 'Gespeichert',
}

const pl: typeof en = {
  overview: 'Przegląd',
  sequences: 'Sekwencje',
  pool: 'Pula skrzynek',
  settings: 'InboxKit',
  overviewSub: 'Kondycja dostarczalności, dzienny limit wysyłki i odpowiedzi',
  sequencesSub: 'Sekwencje e-mail 1:1 połączone z Playbooks i Pipeline',
  poolSub: 'Izolowane domeny i skrzynki Google, Microsoft oraz Azure',
  settingsSub: 'Konfiguracja InboxKit API, domen HTTPS i webhooków RFC-8058',
  saved: 'Zapisano',
}

const nb: typeof en = {
  overview: 'Oversikt',
  sequences: 'Sekvenser',
  pool: 'Postbokspool',
  settings: 'InboxKit',
  overviewSub: 'Leveringshelse, gjenværende daglig kapasitet og svarprosent',
  sequencesSub: '1:1 e-postsekvenser koblet til Playbooks og Pipeline',
  poolSub: 'Isolerte Google-, Microsoft- og Azure-domener og postbokser',
  settingsSub: 'InboxKit API, HTTPS-endepunkter og RFC-8058-webhooks',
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
