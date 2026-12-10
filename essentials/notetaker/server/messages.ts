import type { Language } from '@openbase/app-sdk'

type ErrorMessages = {
  adminOnly: string
  membersOnly: string
  hostOnly: string
  tickDenied: string
  meetingNotFound: string
  noteNotFound: string
  actionNotFound: string
  notesDisabled: string
  noTranscript: string
  shareLimitHost: string
  shareLimitParticipants: string
  invalidPeople: string
  invalidActions: string
  invalidDueDate: string
  invalidList: string
  conflictRetry: string
}

export const ERRORS: Record<Language, ErrorMessages> = {
  en: {
    adminOnly: 'Only workspace admins may change Notetaker settings',
    membersOnly: 'Only active workspace members may use Notetaker',
    hostOnly: 'Only the host of this meeting may do that',
    tickDenied: 'Only the host or the action item owner may update its status',
    meetingNotFound: 'No such meeting, or you do not have access to it',
    noteNotFound: 'No such note, or you do not have access to it',
    actionNotFound: 'No such action item, or you do not have access to it',
    notesDisabled: 'Notetaker is turned off in workspace settings',
    noTranscript: 'This note has no stored transcript to regenerate from',
    shareLimitHost: 'Workspace settings restrict notes to the host only',
    shareLimitParticipants: 'Workspace settings allow sharing only with meeting participants',
    invalidPeople: 'Every recipient must be an active workspace member',
    invalidActions: 'Action items must be a list of items with text',
    invalidDueDate: 'Due dates must use the format YYYY-MM-DD',
    invalidList: 'Expected a list of text entries',
    conflictRetry: 'The note changed while you were updating it; please try again',
  },
  de: {
    adminOnly: 'Nur Workspace-Admins dürfen die Notetaker-Einstellungen ändern',
    membersOnly: 'Nur aktive Workspace-Mitglieder dürfen Notetaker nutzen',
    hostOnly: 'Nur der Gastgeber dieses Meetings darf das tun',
    tickDenied: 'Nur der Gastgeber oder die verantwortliche Person darf den Status ändern',
    meetingNotFound: 'Dieses Meeting existiert nicht oder du hast keinen Zugriff darauf',
    noteNotFound: 'Diese Notiz existiert nicht oder du hast keinen Zugriff darauf',
    actionNotFound: 'Diese Aufgabe existiert nicht oder du hast keinen Zugriff darauf',
    notesDisabled: 'Notetaker ist in den Workspace-Einstellungen deaktiviert',
    noTranscript: 'Diese Notiz enthält kein gespeichertes Transkript zur Neugenerierung',
    shareLimitHost: 'Die Workspace-Einstellungen beschränken Notizen auf den Gastgeber',
    shareLimitParticipants: 'Die Workspace-Einstellungen erlauben das Teilen nur mit Meeting-Teilnehmenden',
    invalidPeople: 'Alle Empfänger müssen aktive Workspace-Mitglieder sein',
    invalidActions: 'Aufgaben müssen eine Liste von Einträgen mit Text sein',
    invalidDueDate: 'Fälligkeitsdaten müssen im Format JJJJ-MM-TT angegeben werden',
    invalidList: 'Es wurde eine Liste von Texteinträgen erwartet',
    conflictRetry: 'Die Notiz wurde während der Bearbeitung geändert; bitte versuche es erneut',
  },
  pl: {
    adminOnly: 'Tylko administratorzy przestrzeni mogą zmieniać ustawienia Notetaker',
    membersOnly: 'Tylko aktywni członkowie przestrzeni mogą korzystać z Notetaker',
    hostOnly: 'Tylko prowadzący to spotkanie może to zrobić',
    tickDenied: 'Tylko prowadzący lub właściciel zadania może zmienić jego status',
    meetingNotFound: 'Takie spotkanie nie istnieje albo nie masz do niego dostępu',
    noteNotFound: 'Taka notatka nie istnieje albo nie masz do niej dostępu',
    actionNotFound: 'Takie zadanie nie istnieje albo nie masz do niego dostępu',
    notesDisabled: 'Notetaker jest wyłączony w ustawieniach przestrzeni',
    noTranscript: 'Ta notatka nie ma zapisanej transkrypcji do ponownego wygenerowania',
    shareLimitHost: 'Ustawienia przestrzeni ograniczają notatki wyłącznie do prowadzącego',
    shareLimitParticipants: 'Ustawienia przestrzeni pozwalają udostępniać wyłącznie uczestnikom spotkania',
    invalidPeople: 'Każdy odbiorca musi być aktywnym członkiem przestrzeni',
    invalidActions: 'Zadania muszą być listą pozycji zawierających tekst',
    invalidDueDate: 'Terminy muszą mieć format RRRR-MM-DD',
    invalidList: 'Oczekiwano listy wpisów tekstowych',
    conflictRetry: 'Notatka została zmieniona w trakcie zapisywania; spróbuj ponownie',
  },
  nb: {
    adminOnly: 'Bare arbeidsområdeadministratorer kan endre Notetaker-innstillinger',
    membersOnly: 'Bare aktive medlemmer i arbeidsområdet kan bruke Notetaker',
    hostOnly: 'Bare verten for dette møtet kan gjøre det',
    tickDenied: 'Bare verten eller eieren av oppgaven kan endre statusen',
    meetingNotFound: 'Møtet finnes ikke, eller du har ikke tilgang til det',
    noteNotFound: 'Notatet finnes ikke, eller du har ikke tilgang til det',
    actionNotFound: 'Oppgaven finnes ikke, eller du har ikke tilgang til den',
    notesDisabled: 'Notetaker er slått av i innstillingene for arbeidsområdet',
    noTranscript: 'Dette notatet har ikke noe lagret transkript å generere på nytt fra',
    shareLimitHost: 'Innstillingene for arbeidsområdet begrenser notater til kun verten',
    shareLimitParticipants: 'Innstillingene for arbeidsområdet tillater kun deling med møtedeltakere',
    invalidPeople: 'Hver mottaker må være et aktivt medlem i arbeidsområdet',
    invalidActions: 'Oppgaver må være en liste med punkter med tekst',
    invalidDueDate: 'Frister må ha formatet ÅÅÅÅ-MM-DD',
    invalidList: 'Forventet en liste med tekstlinjer',
    conflictRetry: 'Notatet ble endret mens du oppdaterte det; prøv igjen',
  },
}

export type LocalizedNotice = Record<Language, { title: string; body: string }>

const MEETING_FALLBACK: Record<Language, string> = {
  en: 'Meeting',
  de: 'Besprechung',
  pl: 'Spotkanie',
  nb: 'Møte',
}

function titleOrFallback(meetingTitle: string, lang: Language): string {
  const trimmed = meetingTitle.trim()
  return trimmed || MEETING_FALLBACK[lang]
}

export function noteReadyNotice(meetingTitle: string, summary: string, shared: boolean): LocalizedNotice {
  const preview = summary.trim().slice(0, 240)
  return {
    en: {
      title: shared ? `Notes shared: ${titleOrFallback(meetingTitle, 'en')}` : `Meeting notes ready: ${titleOrFallback(meetingTitle, 'en')}`,
      body: preview || (shared ? 'Meeting notes were shared with you.' : 'Your meeting notes are ready.'),
    },
    de: {
      title: shared ? `Notizen geteilt: ${titleOrFallback(meetingTitle, 'de')}` : `Besprechungsnotizen bereit: ${titleOrFallback(meetingTitle, 'de')}`,
      body: preview || (shared ? 'Besprechungsnotizen wurden mit dir geteilt.' : 'Deine Besprechungsnotizen sind bereit.'),
    },
    pl: {
      title: shared ? `Udostępniono notatki: ${titleOrFallback(meetingTitle, 'pl')}` : `Notatki ze spotkania gotowe: ${titleOrFallback(meetingTitle, 'pl')}`,
      body: preview || (shared ? 'Udostępniono ci notatki ze spotkania.' : 'Twoje notatki ze spotkania są gotowe.'),
    },
    nb: {
      title: shared ? `Notater delt: ${titleOrFallback(meetingTitle, 'nb')}` : `Møtenotater klare: ${titleOrFallback(meetingTitle, 'nb')}`,
      body: preview || (shared ? 'Møtenotater ble delt med deg.' : 'Møtenotatene dine er klare.'),
    },
  }
}

export function actionItemsNotice(meetingTitle: string, count: number): LocalizedNotice {
  const plItems =
    count === 1
      ? '1 nowe zadanie'
      : count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 12 || count % 100 > 14)
        ? `${count} nowe zadania`
        : `${count} nowych zadań`
  return {
    en: {
      title: `${count === 1 ? '1 action item' : `${count} action items`} for you: ${titleOrFallback(meetingTitle, 'en')}`,
      body: 'Open the meeting notes to review and tick off your action items.',
    },
    de: {
      title: `${count === 1 ? '1 Aufgabe' : `${count} Aufgaben`} für dich: ${titleOrFallback(meetingTitle, 'de')}`,
      body: 'Öffne die Besprechungsnotizen, um deine Aufgaben anzusehen und abzuhaken.',
    },
    pl: {
      title: `${plItems} dla ciebie: ${titleOrFallback(meetingTitle, 'pl')}`,
      body: 'Otwórz notatki ze spotkania, aby przejrzeć i odhaczyć swoje zadania.',
    },
    nb: {
      title: `${count === 1 ? '1 oppgave' : `${count} oppgaver`} til deg: ${titleOrFallback(meetingTitle, 'nb')}`,
      body: 'Åpne møtenotatene for å se gjennom og huke av oppgavene dine.',
    },
  }
}

type RecapLabels = {
  subject: (title: string) => string
  summary: string
  decisions: string
  actions: string
  questions: string
  due: (d: string) => string
  openLink: (path: string) => string
}

const RECAP_LABELS: Record<Language, RecapLabels> = {
  en: {
    subject: (title) => `Meeting notes: ${title}`,
    summary: 'Summary',
    decisions: 'Decisions',
    actions: 'Action items',
    questions: 'Open questions',
    due: (d) => `due ${d}`,
    openLink: (path) => `Open the full notes in Notetaker: ${path}`,
  },
  de: {
    subject: (title) => `Besprechungsnotizen: ${title}`,
    summary: 'Zusammenfassung',
    decisions: 'Entscheidungen',
    actions: 'Aufgaben',
    questions: 'Offene Fragen',
    due: (d) => `fällig am ${d}`,
    openLink: (path) => `Vollständige Notizen in Notetaker öffnen: ${path}`,
  },
  pl: {
    subject: (title) => `Notatki ze spotkania: ${title}`,
    summary: 'Podsumowanie',
    decisions: 'Decyzje',
    actions: 'Zadania',
    questions: 'Otwarte pytania',
    due: (d) => `termin ${d}`,
    openLink: (path) => `Otwórz pełne notatki w Notetaker: ${path}`,
  },
  nb: {
    subject: (title) => `Møtenotater: ${title}`,
    summary: 'Sammendrag',
    decisions: 'Beslutninger',
    actions: 'Oppgaver',
    questions: 'Åpne spørsmål',
    due: (d) => `frist ${d}`,
    openLink: (path) => `Åpne hele notatet i Notetaker: ${path}`,
  },
}

export type RecapMailInput = {
  noteId: string
  /** An absolute link to the note, or null when the workspace address is unknown. */
  link: string | null
  meetingTitle: string
  summary: string
  decisions: readonly string[]
  questions: readonly string[]
  actions: readonly { text: string; ownerName: string | null; due: string | null }[]
}

/** Renders a recap email in the recipient's language with a link to `/n/<id>` and never the transcript. */
export function renderRecapMail(lang: Language, input: RecapMailInput): { subject: string; text: string } {
  const l = RECAP_LABELS[lang]
  const title = titleOrFallback(input.meetingTitle, lang)
  const lines: string[] = []

  if (input.summary.trim()) {
    lines.push(l.summary, input.summary.trim(), '')
  }
  if (input.decisions.length) {
    lines.push(l.decisions, ...input.decisions.map((d) => `- ${d}`), '')
  }
  if (input.actions.length) {
    lines.push(
      l.actions,
      ...input.actions.map((a) => {
        const meta = [a.ownerName, a.due ? l.due(a.due) : null].filter(Boolean).join(', ')
        return meta ? `- ${a.text} (${meta})` : `- ${a.text}`
      }),
      '',
    )
  }
  if (input.questions.length) {
    lines.push(l.questions, ...input.questions.map((q) => `- ${q}`), '')
  }
  if (input.link) lines.push(l.openLink(input.link))

  return {
    subject: l.subject(title),
    text: lines.join('\n').trim(),
  }
}
