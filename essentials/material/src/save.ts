import { useClient } from '@openbase/app-sdk/react'
import { notify, saveFileDialog, useNavigate } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import { blobOf, opensAgain } from './files'
import { useStrings } from './i18n'
import { errorText } from './strings'

/** A file MaterialCraft saved that is no new version of the open file: its project, an export, a new file. */
export type SaveAs = { type: 'saveAs'; name: string; data: string }

/**
 * Stores what the canvas hands over in the drive. With `folder` (a new file from the Files
 * view, `null` for the person's own files) it goes there and the editor opens it again, so the
 * next save is a new version; otherwise the person picks where in the save dialog.
 */
export function useSaveAs(folder?: string | null): (message: SaveAs) => void {
  const t = useStrings()
  const client = useClient(app)
  const navigate = useNavigate()
  return (message) => {
    if (message?.type !== 'saveAs') return
    void (async () => {
      try {
        const target = folder !== undefined ? { folder, name: message.name } : await saveFileDialog({ name: message.name, title: t.saveAsTitle })
        if (!target) return
        const saved = await client.files.save(blobOf(message.data), target)
        void notify(t.saved.replace('{name}', () => saved.name))
        if (folder !== undefined && opensAgain(saved.name)) navigate(`/edit/${saved.id}`, { replace: true })
      } catch (err) {
        void notify(t.notSaved.replace('{error}', () => errorText(err, t)))
      }
    })()
  }
}
