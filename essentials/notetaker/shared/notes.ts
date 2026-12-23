/** What the Notetaker's actions answer; the UI and the server both import these. */

export type Mode = 'off' | 'optIn' | 'participants' | 'always'
export type MeetAccess = 'allowed' | 'denied' | 'unknown'
/** Who a note may be shared with at most: only its host, the people who were in the call, or anyone in the workspace. */
export type ShareLimit = 'host' | 'participants' | 'workspace'
export type NoteStatus = 'waiting' | 'writing' | 'ready' | 'skipped' | 'failed'
/** Why a note has no content: the AI budget was empty, the workspace keeps data in the EU only, Meet does not let Notetaker read the call, or something else went wrong. */
export type NoteReason = 'budget' | 'residency' | 'not_allowed' | 'error'

export type PersonRef = { id: string; name: string }

export type ActionItem = {
  id: string
  text: string
  /** A workspace member (`id`) or a guest named in the call (`id: null`, never notified). */
  owner: { id: string | null; name: string } | null
  /** An ISO date (YYYY-MM-DD) when one was said. */
  due: string | null
  done: boolean
  /** The viewer may tick it: the note's host or the item's owner. */
  canTick: boolean
}

export type NoteSummary = {
  id: string
  meeting: string
  meetingTitle: string
  startedAt: string
  endedAt: string | null
  status: NoteStatus
  reason: NoteReason | null
  summary: string
  isHost: boolean
}

export type NoteView = NoteSummary & {
  session: string
  /** BCP 47 tag of the language spoken, which the notes are written in. */
  language: string | null
  decisions: string[]
  questions: string[]
  actions: ActionItem[]
  /** The transcript the notes were made from: `[HH:MM:SS] Name: text` lines. */
  transcript: { id: string; name: string; size: number; contentType: string } | null
  /** Some speakers could not be captured or transcribed. */
  partial: boolean
  host: PersonRef
  viewers: PersonRef[]
  editedAt: string | null
  /** The host may edit, regenerate and share. */
  canEdit: boolean
}

/** The Notetaker's view of one meeting, for its tab and in-call panel in Meet. */
export type MeetingPanel = {
  meeting: string
  mode: Mode
  access: MeetAccess
  /** A call of the meeting is running now. */
  live: boolean
  isHost: boolean
  /** Notes are being taken of the running call. */
  capturing: boolean
  /** The host switched notes off for the running call. */
  optedOut: boolean
  /** Notes of this meeting the viewer may read, newest first. */
  notes: NoteSummary[]
}

export type TakeNotesResult = { status: 'pending' | 'started' | 'stopped' | 'running' | 'busy' | 'refused' | 'none' }

export type Settings = {
  mode: Mode
  limit: ShareLimit
  /** One free-text instruction added to every note, at most 2000 characters. */
  instruction: string
}

export type SettingsView = Settings & { isAdmin: boolean; access: MeetAccess }

export type ShareOptions = { limit: ShareLimit; candidates: PersonRef[]; viewers: PersonRef[] }

export type ActionEdit = { id?: string; text: string; owner: { id: string | null; name: string } | null; due: string | null; done?: boolean }
