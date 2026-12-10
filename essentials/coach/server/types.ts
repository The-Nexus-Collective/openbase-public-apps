import type { AppDefinition, Language, RecordOf } from '@openbase/app-sdk'
import type { ActionContext, FormatsClient } from '@openbase/app-sdk/server'
import type app from '../openbase.app'
import type {
  coachBriefs,
  coachCards,
  coachLines,
  coachNotes,
  coachReports,
  coachSessions,
  coachSettings,
} from '../coach.collections'

export { COACH_LIVE_MODELS, COACH_REPORT_MODEL } from '../openbase.app'

export type CoachCtx = ActionContext<typeof app extends AppDefinition<infer C> ? C : never>

export type CoachSessionRecord = RecordOf<typeof coachSessions>
export type CoachLineRecord = RecordOf<typeof coachLines>
export type CoachCardRecord = RecordOf<typeof coachCards>
export type CoachReportRecord = RecordOf<typeof coachReports>
export type CoachBriefRecord = RecordOf<typeof coachBriefs>
export type CoachNotesRecord = RecordOf<typeof coachNotes>
export type CoachSettingsRecord = RecordOf<typeof coachSettings>

export const COACH_SESSION_TRIGGER = 'coachSession'

export type ContractItem = {
  ref: string
  format: string
  state: string | null
} & Record<string, unknown>

export type ContractCallResult =
  | { status: 'ok'; result: Record<string, unknown> }
  | { status: 'none' }

export type ContractsApi = {
  get(ref: string): Promise<ContractItem | null>
  list(format: string, query?: { limit?: number; cursor?: string; where?: Record<string, string>; state?: string }): Promise<{ items: ContractItem[]; next: string | null }>
  search(format: string, query: string, options?: { limit?: number }): Promise<{ items: (ContractItem & { score: number })[] }>
  call(format: string, action: string, input: Record<string, unknown>, options?: { idempotencyKey?: string }): Promise<ContractCallResult>
}

/** SDK types only built-in platform formats; external contracts declared in `contracts.asks` are read through this view. */
export function contracts(formats: FormatsClient): ContractsApi {
  return formats as unknown as ContractsApi
}

export function errorCodeOf(err: unknown): string {
  return typeof err === 'object' && err !== null && typeof (err as { code?: unknown }).code === 'string'
    ? (err as { code: string }).code
    : ''
}

export function errorStatusOf(err: unknown): number | null {
  return typeof err === 'object' && err !== null && typeof (err as { status?: unknown }).status === 'number'
    ? (err as { status: number }).status
    : null
}

export function isConflict(err: unknown): boolean {
  return errorCodeOf(err) === 'conflict'
}

export function isForbidden(err: unknown): boolean {
  return errorCodeOf(err) === 'forbidden' || errorStatusOf(err) === 403
}

export function isNotFound(err: unknown): boolean {
  return errorCodeOf(err) === 'not_found' || errorStatusOf(err) === 404
}

export type CoachTextBundle = {
  reportDone: (title: string) => string
  reportDoneBody: string
  coachOff: string
  adminsOnly: string
  consentRequired: string
  emptyTranscript: string
  sessionNotFound: string
  cardNotFound: string
  briefNotFound: string
  reportNotReady: string
  sessionNotLive: string
  meetingNotFound: string
  meetingNotLive: string
  meetingForbidden: string
}

export const COACH_TEXT: Record<Language, CoachTextBundle> = {
  en: {
    reportDone: (title) => `Your coaching report for “${title}” is ready`,
    reportDoneBody: 'Open it to review key moments and send next steps.',
    coachOff: 'The coach is switched off for this workspace.',
    adminsOnly: 'Only workspace admins can change this setting.',
    consentRequired: 'Confirm that everyone in the call knows before starting the coach.',
    emptyTranscript: 'No spoken lines were captured during this call.',
    sessionNotFound: 'No such coaching session.',
    cardNotFound: 'No such coaching card.',
    briefNotFound: 'No such coaching brief.',
    reportNotReady: 'The coaching report is not ready yet.',
    sessionNotLive: 'This coaching session is no longer live.',
    meetingNotFound: 'No such meeting, or it is not shared with you.',
    meetingNotLive: 'This meeting is not live right now.',
    meetingForbidden: 'You do not have access to this meeting.',
  },
  de: {
    reportDone: (title) => `Dein Coaching-Bericht zu „${title}“ ist fertig`,
    reportDoneBody: 'Öffne ihn, um wichtige Momente anzusehen und nächste Schritte zu senden.',
    coachOff: 'Der Coach ist für diesen Arbeitsbereich ausgeschaltet.',
    adminsOnly: 'Nur Arbeitsbereichs-Admins können diese Einstellung ändern.',
    consentRequired: 'Bestätige vor dem Start, dass alle im Gespräch Bescheid wissen.',
    emptyTranscript: 'Während dieses Gesprächs wurden keine gesprochenen Zeilen erfasst.',
    sessionNotFound: 'Keine solche Coaching-Sitzung gefunden.',
    cardNotFound: 'Keine solche Coaching-Karte gefunden.',
    briefNotFound: 'Kein solches Coaching-Briefing gefunden.',
    reportNotReady: 'Der Coaching-Bericht ist noch nicht fertig.',
    sessionNotLive: 'Diese Coaching-Sitzung läuft nicht mehr.',
    meetingNotFound: 'Kein solches Meeting, oder es ist nicht für dich freigegeben.',
    meetingNotLive: 'Dieses Meeting läuft gerade nicht.',
    meetingForbidden: 'Du hast keinen Zugriff auf dieses Meeting.',
  },
  pl: {
    reportDone: (title) => `Twój raport coachingowy ze spotkania „${title}” jest gotowy`,
    reportDoneBody: 'Otwórz go, aby przejrzeć kluczowe momenty i wysłać kolejne kroki.',
    coachOff: 'Coach jest wyłączony w tej przestrzeni roboczej.',
    adminsOnly: 'Tylko administratorzy przestrzeni roboczej mogą zmienić to ustawienie.',
    consentRequired: 'Potwierdź przed uruchomieniem, że wszyscy uczestnicy rozmowy wiedzą o coachu.',
    emptyTranscript: 'Podczas tej rozmowy nie zarejestrowano żadnych wypowiedzi.',
    sessionNotFound: 'Nie znaleziono takiej sesji coachingowej.',
    cardNotFound: 'Nie znaleziono takiej karty coachingowej.',
    briefNotFound: 'Nie znaleziono takiego briefu coachingowego.',
    reportNotReady: 'Raport coachingowy nie jest jeszcze gotowy.',
    sessionNotLive: 'Ta sesja coachingowa nie jest już aktywna.',
    meetingNotFound: 'Nie znaleziono takiego spotkania lub nie masz do niego dostępu.',
    meetingNotLive: 'To spotkanie nie trwa teraz na żywo.',
    meetingForbidden: 'Nie masz dostępu do tego spotkania.',
  },
  nb: {
    reportDone: (title) => `Coachingrapporten din for «${title}» er klar`,
    reportDoneBody: 'Åpne den for å se gjennom viktige øyeblikk og sende neste steg.',
    coachOff: 'Coachen er slått av for dette arbeidsområdet.',
    adminsOnly: 'Bare arbeidsområdeadministratorer kan endre denne innstillingen.',
    consentRequired: 'Bekreft at alle i samtalen vet om det før du starter coachen.',
    emptyTranscript: 'Ingen talte linjer ble fanget opp i denne samtalen.',
    sessionNotFound: 'Fant ingen slik coachingøkt.',
    cardNotFound: 'Fant ingen slik coachingkort.',
    briefNotFound: 'Fant ingen slik coachingbrief.',
    reportNotReady: 'Coachingrapporten er ikke klar ennå.',
    sessionNotLive: 'Denne coachingøkten er ikke lenger aktiv.',
    meetingNotFound: 'Fant ingen slik samtale, eller den er ikke delt med deg.',
    meetingNotLive: 'Dette møtet pågår ikke akkurat nå.',
    meetingForbidden: 'Du har ikke tilgang til dette møtet.',
  },
}

const clipTitle = (s: string) => (s.length > 200 ? `${s.slice(0, 199)}…` : s)

export function coachNotification(text: (language: Language) => { title: string; body?: string }) {
  const at = (language: Language) => {
    const t = text(language)
    return { ...t, title: clipTitle(t.title) }
  }
  return { ...at('en'), translations: { de: at('de'), pl: at('pl'), nb: at('nb') } }
}
