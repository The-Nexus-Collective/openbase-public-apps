import { createExtension, createImageBlockSpec } from '@blocknote/core'
import { ScreenReaderOnlySubmit, useBlockNoteEditor, useComponentsContext, useEditorState, usePortalElement } from '@blocknote/react'
import { useEffect, useState, type ChangeEvent, type RefObject } from 'react'
import type { PageEditor } from './schema'
import { useEditorWords } from './words-editor'

const WEB = /^https?:\/\/[^\s]+$/i
const SHOW = 'openpages:show-image'

const base = createImageBlockSpec()
const render = base.implementation.render!

export const imageBlock: typeof base = {
  ...base,
  config: { ...base.config, propSchema: { ...base.config.propSchema, link: { default: '' } } } as typeof base.config,
  implementation: {
    ...base.implementation,
    render(block, editor) {
      const made = render.call(this, block, editor)
      const link = String((block.props as { link?: unknown }).link ?? '')
      if (!WEB.test(link) || !(made.dom instanceof HTMLElement)) return made
      const doc = made.dom.ownerDocument
      const anchor = doc.createElement('a')
      anchor.className = 'image-link'
      anchor.href = link
      anchor.target = '_blank'
      anchor.rel = 'noopener noreferrer'
      anchor.contentEditable = 'false'
      anchor.textContent = `↗ ${hostOf(link)}`
      made.dom.appendChild(anchor)
      made.dom.classList.add('image-linked')
      return made
    },
  },
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

export function showImage(editor: PageEditor, block: string, original = false): boolean {
  const target = editor.getBlock(block)
  if (!target || target.type !== 'image' || !target.props.url) return false
  editor.prosemirrorView?.dom.ownerDocument.dispatchEvent(new CustomEvent(SHOW, { detail: { block, original } }))
  return true
}

export const imageKeys = createExtension({
  key: 'imageKeys',
  keyboardShortcuts: {
    Space: ({ editor }) => {
      const page = editor as unknown as PageEditor
      if (page.prosemirrorState.selection.$from.parent.isTextblock) return false
      return showImage(page, page.getTextCursorPosition().block.id)
    },
  },
})

export function ImageViewer({ frame }: { frame: RefObject<HTMLElement | null> }) {
  const words = useEditorWords()
  const [shown, setShown] = useState<{ src: string; alt: string; original: boolean } | null>(null)
  useEffect(() => {
    const doc = frame.current?.ownerDocument
    if (!doc) return
    const open = (event: Event) => {
      const { block, original } = (event as CustomEvent<{ block: string; original: boolean }>).detail
      const img = frame.current?.querySelector<HTMLImageElement>(`[data-node-type="blockContainer"][data-id="${CSS.escape(block)}"] img`)
      if (img?.src) setShown({ src: img.src, alt: img.alt, original })
    }
    doc.addEventListener(SHOW, open)
    return () => doc.removeEventListener(SHOW, open)
  }, [frame])
  useEffect(() => {
    const doc = frame.current?.ownerDocument
    if (!doc || !shown) return
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' && event.key !== ' ') return
      event.preventDefault()
      event.stopPropagation()
      setShown(null)
    }
    doc.addEventListener('keydown', key, true)
    return () => doc.removeEventListener('keydown', key, true)
  }, [frame, shown])
  if (!shown) return null
  return (
    <div className={`image-viewer${shown.original ? ' image-viewer-original' : ''}`} role="dialog" aria-modal="true" aria-label={shown.original ? words.originalImage : words.fullScreen} onClick={() => setShown(null)}>
      <img src={shown.src} alt={shown.alt} />
      <button type="button" className="image-viewer-close" aria-label={words.closeFullScreen} title={words.closeFullScreen} onClick={() => setShown(null)}>
        ✕
      </button>
    </div>
  )
}

type ImageBlock = { id: string; type: string; props: Record<string, unknown> }

function useSelectedImage(): ImageBlock | undefined {
  const editor = useBlockNoteEditor()
  return useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const blocks = e.getSelection()?.blocks ?? [e.getTextCursorPosition().block]
      const only = blocks.length === 1 ? (blocks[0] as unknown as ImageBlock) : undefined
      return only?.type === 'image' && only.props.url ? only : undefined
    },
  })
}

function PropButton({ prop, label, hint, icon, check }: { prop: 'name' | 'link'; label: string; hint: string; icon: string; check?: (value: string) => boolean }) {
  const Components = useComponentsContext()
  const editor = useBlockNoteEditor()
  const portal = usePortalElement()
  const block = useSelectedImage()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  if (!Components || !block || !editor.isEditable) return null
  const keep = () => {
    const value = draft.trim()
    if (check && value && !check(value)) return
    editor.updateBlock(block.id, { props: { [prop]: value } } as never)
    setOpen(false)
    editor.focus()
  }
  return (
    <Components.Generic.Popover.Root
      open={open}
      onOpenChange={(next) => {
        if (next) setDraft(String(block.props[prop] ?? ''))
        else editor.focus()
        setOpen(next)
      }}
      portalElement={portal}
    >
      <Components.Generic.Popover.Trigger>
        <Components.FormattingToolbar.Button
          className="bn-button"
          label={label}
          mainTooltip={label}
          isSelected={Boolean(block.props[prop])}
          icon={<span aria-hidden>{icon}</span>}
          onClick={() => {
            setDraft(String(block.props[prop] ?? ''))
            setOpen(!open)
          }}
        />
      </Components.Generic.Popover.Trigger>
      <Components.Generic.Popover.Content className="bn-popover-content bn-form-popover" variant="form-popover">
        <Components.Generic.Form.Root onSubmit={keep} submitButton={<ScreenReaderOnlySubmit />}>
          <Components.Generic.Form.TextInput
            name={`image-${prop}`}
            icon={<span aria-hidden>{icon}</span>}
            value={draft}
            autoFocus
            placeholder={hint}
            onChange={(e: ChangeEvent<HTMLInputElement>) => setDraft(e.currentTarget.value)}
          />
        </Components.Generic.Form.Root>
      </Components.Generic.Popover.Content>
    </Components.Generic.Popover.Root>
  )
}

export function AltTextButton() {
  const words = useEditorWords()
  return <PropButton prop="name" label={words.altText} hint={words.altTextHint} icon="Alt" />
}

export function ImageLinkButton() {
  const words = useEditorWords()
  return <PropButton prop="link" label={words.imageLink} hint={words.imageLinkHint} icon="🔗" check={(value) => WEB.test(value)} />
}

export function FullScreenButton() {
  const Components = useComponentsContext()
  const editor = useBlockNoteEditor()
  const words = useEditorWords()
  const block = useSelectedImage()
  if (!Components || !block) return null
  return <Components.FormattingToolbar.Button className="bn-button" label={words.fullScreen} mainTooltip={words.fullScreen} icon={<span aria-hidden>⛶</span>} onClick={() => showImage(editor as unknown as PageEditor, block.id)} />
}

export function OriginalButton() {
  const Components = useComponentsContext()
  const editor = useBlockNoteEditor()
  const words = useEditorWords()
  const block = useSelectedImage()
  if (!Components || !block) return null
  return <Components.FormattingToolbar.Button className="bn-button" label={words.originalImage} mainTooltip={words.originalImageHint} icon={<span aria-hidden>1:1</span>} onClick={() => showImage(editor as unknown as PageEditor, block.id, true)} />
}
