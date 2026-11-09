import { OpenBaseError, type CommandOutcome } from '@openbase/app-sdk/server'
import app from '../openbase.app'

/** The drive file kinds OpenMaterial opens (`opens.formats`). */
export const KINDS: readonly string[] = app.opens?.formats ?? []
/** OpenMaterial's own and other project files, which the drive keeps as files of no known kind (`opens.extensions`). */
export const EXTENSIONS: readonly string[] = app.opens?.extensions ?? []

const extension = (name: string) => {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot).toLowerCase() : ''
}

/** Whether OpenMaterial opens a drive file of this kind and name, as the shell's "open with" decides it. */
export function opens(format: unknown, name: string): boolean {
  if (typeof format === 'string' && KINDS.includes(format)) return true
  return format === 'other' && EXTENSIONS.includes(extension(name))
}

/**
 * A file name for the drive, without characters drives and desktops refuse, keeping the
 * extension of `was` when the new name has none of its own: a rename never changes the type.
 */
export function fileName(name: string, was: string): string {
  const base = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180)
  if (!base) throw new OpenBaseError(400, 'invalid_input', 'name is empty')
  const ext = extension(was)
  return ext && extension(base) !== ext ? `${base}${ext}` : base
}

/** A drive command that ran, or why not, as an error the caller can act on. */
export function settled(outcome: CommandOutcome): Extract<CommandOutcome, { status: 'ok' } | { status: 'approval_required' }> {
  if (outcome.status === 'ok' || outcome.status === 'approval_required') return outcome
  if (outcome.status === 'dry-run') throw new OpenBaseError(500, 'internal', 'The change was only tried, not made')
  const status = outcome.error === 'not_found' ? 404 : outcome.error === 'forbidden' ? 403 : outcome.error === 'conflict' ? 409 : 400
  throw new OpenBaseError(status, outcome.error, outcome.message)
}
