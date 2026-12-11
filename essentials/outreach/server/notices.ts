import type { Language } from '@openbase/app-sdk'

/**
 * What Outreach tells people in notifications, in every language; the
 * platform hands each person the one for their language. Notes kept on
 * records (`lastError`) are codes from NOTE, which the screens translate;
 * anything else there is an error text from a provider, shown as it came.
 */

type Text = { title: string; body?: string }
type Notice = Record<Language, Text>

export const NOTE = {
  waitingApproval: 'note:waiting_approval',
  noCapacity: 'note:no_capacity_today',
  pipelineOutdated: 'note:pipeline_outdated',
  angleStopped: 'note:angle_stopped',
  angleNotReviewed: 'note:angle_not_reviewed',
  basisChanged: 'note:basis_changed',
  leadMarketMissing: 'note:lead_market_missing',
  sequencePaused: 'note:sequence_paused',
  briefingUnavailable: 'note:briefing_unavailable',
  dossierUnavailable: 'note:dossier_unavailable',
  humanReview: 'note:human_review',
  crmOrPipelineMissing: 'note:crm_or_pipeline_missing',
} as const

export function noticeFields(notice: Notice): Text & { translations: Partial<Record<Language, Text>> } {
  const { en, ...rest } = notice
  return { ...en, translations: rest }
}

export const notices = {
  reply: (name: string, summary: string): Notice => ({
    en: { title: `Reply from ${name}`, body: summary },
    de: { title: `Antwort von ${name}`, body: summary },
    pl: { title: `Odpowiedź od ${name}`, body: summary },
    nb: { title: `Svar fra ${name}`, body: summary },
  }),
  reconnect: (address: string): Notice => ({
    en: { title: `Connect ${address} again`, body: 'Its sign-in stopped working, so Outreach stopped sending from it.' },
    de: { title: `${address} neu verbinden`, body: 'Die Anmeldung funktioniert nicht mehr, deshalb sendet Outreach nicht mehr darüber.' },
    pl: { title: `Połącz ponownie ${address}`, body: 'Logowanie przestało działać, więc Outreach przestał z niej wysyłać.' },
    nb: { title: `Koble til ${address} på nytt`, body: 'Innloggingen virker ikke lenger, så Outreach sluttet å sende fra den.' },
  }),
  signInStopped: (address: string): Notice => ({
    en: { title: `Sign-in failed for ${address}`, body: 'Automatic sign-in stopped working, so Outreach paused sending from it and will try again.' },
    de: { title: `Anmeldung für ${address} fehlgeschlagen`, body: 'Die automatische Anmeldung funktioniert nicht mehr. Outreach pausiert den Versand darüber und versucht es erneut.' },
    pl: { title: `Logowanie do ${address} nie powiodło się`, body: 'Automatyczne logowanie przestało działać, więc Outreach wstrzymał wysyłkę z tej skrzynki i spróbuje ponownie.' },
    nb: { title: `Innloggingen for ${address} feilet`, body: 'Automatisk innlogging sluttet å virke, så Outreach satte sending fra den på pause og prøver igjen.' },
  }),
  quarantined: (address: string, reason: string): Notice => ({
    en: { title: `Mailbox quarantined: ${address}`, body: reason },
    de: { title: `Postfach in Quarantäne: ${address}`, body: reason },
    pl: { title: `Skrzynka w kwarantannie: ${address}`, body: reason },
    nb: { title: `Postboks i karantene: ${address}`, body: reason },
  }),
  enrolled: (sequence: string, enrolled: number, skipped: number): Notice => ({
    en: { title: `${sequence}: everyone is added`, body: `${enrolled} added, ${skipped} skipped.` },
    de: { title: `${sequence}: alle sind hinzugefügt`, body: `${enrolled} hinzugefügt, ${skipped} übersprungen.` },
    pl: { title: `${sequence}: wszyscy dodani`, body: `Dodano ${enrolled}, pominięto ${skipped}.` },
    nb: { title: `${sequence}: alle er lagt til`, body: `${enrolled} lagt til, ${skipped} hoppet over.` },
  }),
  humanReview: (name: string, reason: string): Notice => ({
    en: { title: `Review needed for ${name}`, body: reason },
    de: { title: `Prüfung nötig für ${name}`, body: reason },
    pl: { title: `Wymagana weryfikacja dla ${name}`, body: reason },
    nb: { title: `Gjennomgang nødvendig for ${name}`, body: reason },
  }),
}
