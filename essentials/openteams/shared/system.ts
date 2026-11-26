import type { Language } from '@openbase/app-sdk'

export const SYSTEM_EVENTS = [
  'created',
  'renamed',
  'topic',
  'topicRemoved',
  'public',
  'private',
  'archived',
  'restored',
  'mandatory',
  'voluntary',
  'joined',
  'left',
  'added',
  'removed',
  'pinned',
  'hookConnected',
  'hookRemoved',
  'appJoined',
  'appAdded',
  'appRemoved',
  'huddleStarted',
  'huddleEnded',
] as const

/**
 * `session`, `people` and `minutes` belong to a huddle's line: the room's meeting it is about, who
 * was in it in the order they joined, and how long it lasted. Lines written before `people` keep
 * them, already listed, in `whom`.
 */
export type SystemEvent = { kind: (typeof SYSTEM_EVENTS)[number]; who?: string; whom?: string; name?: string; topic?: string; session?: string; people?: string[]; minutes?: number }

/** `whom` is `people` as a list in the reader's language when the event has them; `many`: it names more than one. */
type Line = Required<Omit<SystemEvent, 'people'>> & { many: boolean }

type Lines = Record<SystemEvent['kind'], (e: Line) => string>

const AND: Record<Language, string> = { en: 'and', de: 'und', pl: 'i', nb: 'og' }

const QUOTES: Record<Language, [string, string]> = { en: ['“', '”'], de: ['„', '“'], pl: ['„', '”'], nb: ['«', '»'] }

const LINES: Record<Language, Lines> = {
  en: {
    created: (e) => `${e.who} created #${e.name}`,
    renamed: (e) => `${e.who} renamed the channel to #${e.name}`,
    topic: (e) => `${e.who} changed the topic: ${e.topic}`,
    topicRemoved: (e) => `${e.who} removed the topic`,
    public: (e) => `${e.who} made the channel public`,
    private: (e) => `${e.who} made the channel private`,
    archived: (e) => `${e.who} archived the channel`,
    restored: (e) => `${e.who} restored the channel`,
    mandatory: (e) => `${e.who} made the channel mandatory for everyone in the workspace`,
    voluntary: (e) => `${e.who} made the channel voluntary again`,
    joined: (e) => `${e.who} joined the channel`,
    left: (e) => `${e.who} left the channel`,
    added: (e) => `${e.who} added ${e.whom}`,
    removed: (e) => `${e.who} removed ${e.whom}`,
    pinned: (e) => `${e.who} pinned a message`,
    hookConnected: (e) => `${e.who} connected the integration ${e.name}`,
    hookRemoved: (e) => `${e.who} disconnected the integration ${e.name}`,
    appJoined: (e) => `The app ${e.name} joined`,
    appAdded: (e) => `${e.who} added the app ${e.name}`,
    appRemoved: (e) => `${e.who} removed the app ${e.name}`,
    huddleStarted: (e) => `${e.who} started a huddle`,
    huddleEnded: (e) => `${e.whom} ${e.many ? 'were' : 'was'} in the huddle for ${e.minutes} min`,
  },
  de: {
    created: (e) => `${e.who} hat #${e.name} erstellt`,
    renamed: (e) => `${e.who} hat den Kanal in #${e.name} umbenannt`,
    topic: (e) => `${e.who} hat das Thema geändert: ${e.topic}`,
    topicRemoved: (e) => `${e.who} hat das Thema entfernt`,
    public: (e) => `${e.who} hat den Kanal öffentlich gemacht`,
    private: (e) => `${e.who} hat den Kanal privat gemacht`,
    archived: (e) => `${e.who} hat den Kanal archiviert`,
    restored: (e) => `${e.who} hat den Kanal wiederhergestellt`,
    mandatory: (e) => `${e.who} hat den Kanal für alle im Workspace verbindlich gemacht`,
    voluntary: (e) => `${e.who} hat den Kanal wieder freiwillig gemacht`,
    joined: (e) => `${e.who} ist beigetreten`,
    left: (e) => `${e.who} hat den Kanal verlassen`,
    added: (e) => `${e.who} hat ${e.whom} hinzugefügt`,
    removed: (e) => `${e.who} hat ${e.whom} entfernt`,
    pinned: (e) => `${e.who} hat eine Nachricht angeheftet`,
    hookConnected: (e) => `${e.who} hat die Integration ${e.name} verbunden`,
    hookRemoved: (e) => `${e.who} hat die Integration ${e.name} getrennt`,
    appJoined: (e) => `Die App ${e.name} ist beigetreten`,
    appAdded: (e) => `${e.who} hat die App ${e.name} hinzugefügt`,
    appRemoved: (e) => `${e.who} hat die App ${e.name} entfernt`,
    huddleStarted: (e) => `${e.who} hat einen Huddle gestartet`,
    huddleEnded: (e) => `${e.whom} ${e.many ? 'waren' : 'war'} ${e.minutes} Min. im Huddle`,
  },
  pl: {
    created: (e) => `${e.who} tworzy #${e.name}`,
    renamed: (e) => `${e.who} zmienia nazwę kanału na #${e.name}`,
    topic: (e) => `${e.who} zmienia temat: ${e.topic}`,
    topicRemoved: (e) => `${e.who} usuwa temat`,
    public: (e) => `${e.who} ustawia kanał jako publiczny`,
    private: (e) => `${e.who} ustawia kanał jako prywatny`,
    archived: (e) => `${e.who} archiwizuje kanał`,
    restored: (e) => `${e.who} przywraca kanał`,
    mandatory: (e) => `${e.who} ustawia kanał jako obowiązkowy dla wszystkich w obszarze roboczym`,
    voluntary: (e) => `${e.who} ustawia kanał z powrotem jako dobrowolny`,
    joined: (e) => `${e.who} dołącza do kanału`,
    left: (e) => `${e.who} opuszcza kanał`,
    added: (e) => `${e.who} dodaje: ${e.whom}`,
    removed: (e) => `${e.who} usuwa: ${e.whom}`,
    pinned: (e) => `${e.who} przypina wiadomość`,
    hookConnected: (e) => `${e.who} podłącza integrację ${e.name}`,
    hookRemoved: (e) => `${e.who} odłącza integrację ${e.name}`,
    appJoined: (e) => `Aplikacja ${e.name} dołącza`,
    appAdded: (e) => `${e.who} dodaje aplikację ${e.name}`,
    appRemoved: (e) => `${e.who} usuwa aplikację ${e.name}`,
    huddleStarted: (e) => `${e.who} rozpoczyna huddle`,
    huddleEnded: (e) => `Huddle z: ${e.whom} trwał ${e.minutes} min`,
  },
  nb: {
    created: (e) => `${e.who} opprettet #${e.name}`,
    renamed: (e) => `${e.who} ga kanalen nytt navn: #${e.name}`,
    topic: (e) => `${e.who} endret emnet: ${e.topic}`,
    topicRemoved: (e) => `${e.who} fjernet emnet`,
    public: (e) => `${e.who} gjorde kanalen offentlig`,
    private: (e) => `${e.who} gjorde kanalen privat`,
    archived: (e) => `${e.who} arkiverte kanalen`,
    restored: (e) => `${e.who} gjenopprettet kanalen`,
    mandatory: (e) => `${e.who} gjorde kanalen obligatorisk for alle i arbeidsområdet`,
    voluntary: (e) => `${e.who} gjorde kanalen frivillig igjen`,
    joined: (e) => `${e.who} ble med i kanalen`,
    left: (e) => `${e.who} forlot kanalen`,
    added: (e) => `${e.who} la til ${e.whom}`,
    removed: (e) => `${e.who} fjernet ${e.whom}`,
    pinned: (e) => `${e.who} festet en melding`,
    hookConnected: (e) => `${e.who} koblet til integrasjonen ${e.name}`,
    hookRemoved: (e) => `${e.who} koblet fra integrasjonen ${e.name}`,
    appJoined: (e) => `Appen ${e.name} ble med`,
    appAdded: (e) => `${e.who} la til appen ${e.name}`,
    appRemoved: (e) => `${e.who} fjernet appen ${e.name}`,
    huddleStarted: (e) => `${e.who} startet en huddle`,
    huddleEnded: (e) => `${e.whom} var i huddlen i ${e.minutes} min`,
  },
}

const QUOTED = new Set<SystemEvent['kind']>(['hookConnected', 'hookRemoved', 'appJoined', 'appAdded', 'appRemoved'])

export function isSystemEvent(value: unknown): value is SystemEvent {
  return Boolean(value) && typeof value === 'object' && (SYSTEM_EVENTS as readonly unknown[]).includes((value as SystemEvent).kind)
}

/** "Anna, Ben and Cara", the same in the engine of the Mac and the iPhone. */
function listOf(people: string[], language: Language): string {
  if (people.length < 2) return people[0] ?? ''
  return `${people.slice(0, -1).join(', ')} ${AND[language]} ${people[people.length - 1]}`
}

export function systemText(e: SystemEvent, language: Language): string {
  const [open, close] = QUOTES[language]
  const name = e.name ?? ''
  const whom = e.people?.length ? listOf(e.people, language) : (e.whom ?? '')
  const many = e.people ? e.people.length > 1 : (whom.match(/\]\(person:/g) ?? []).length > 1
  return LINES[language][e.kind]({ kind: e.kind, who: e.who ?? '', whom, topic: e.topic ?? '', name: QUOTED.has(e.kind) ? `${open}${name}${close}` : name, session: e.session ?? '', minutes: e.minutes ?? 0, many })
}
