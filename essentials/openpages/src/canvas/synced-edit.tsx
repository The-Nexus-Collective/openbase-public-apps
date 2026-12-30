import { BlockNoteView } from '@blocknote/mantine'
import { useCreateBlockNote } from '@blocknote/react'
import { createPortal } from 'react-dom'
import { isPageLink } from './downloads'
import { schema } from './schema'
import { useEditorWords } from './words-editor'
import { useMoreWords } from './words-more'

type Edited = { id: string; children?: Edited[] }

export function joinedBlocks(root: string, blocks: Edited[]): Edited[] {
  const [first, ...rest] = blocks
  if (!first) return []
  return [{ ...first, id: root, children: [...(first.children ?? []), ...rest] }]
}

export function SyncedEditor({ blocks, title, root, onSave, onCancel }: { blocks: unknown[]; title: string; root: string; onSave: (blocks: unknown[]) => void; onCancel: () => void }) {
  const words = useEditorWords()
  const more = useMoreWords()
  const editor = useCreateBlockNote({ schema, initialContent: blocks as never, links: { isValidLink: isPageLink } })
  return createPortal(
    <div className="synced-edit" role="dialog" aria-modal="true" aria-label={more.syncedEdit}>
      <div className="synced-edit-panel">
        <p className="synced-edit-hint">{more.syncedEditHint.replace('{title}', title)}</p>
        <div className="synced-edit-body">
          <BlockNoteView editor={editor} emojiPicker={false} />
        </div>
        <div className="synced-edit-actions">
          <button type="button" className="head-button" onClick={onCancel}>
            {words.cancel}
          </button>
          <button type="button" className="head-button synced-edit-save" onClick={() => onSave(joinedBlocks(root, editor.document as unknown as Edited[]))}>
            {more.syncedSave}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
