import { useBlockNoteEditor, useComponentsContext, useEditorState } from '@blocknote/react'
import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react'
import type { PageEditor } from './schema'
import { useEditorWords } from './words-editor'

const OPEN = 'openpages:crop-image'
export const MASKS = ['none', 'circle', 'rounded', 'square'] as const
export type Mask = (typeof MASKS)[number]
export type Box = { x: number; y: number; w: number; h: number }
const SMALLEST = 0.02
const WHOLE: Box = { x: 0, y: 0, w: 1, h: 1 }

const clamp = (v: number) => Math.min(1, Math.max(0, v))

export function boxBetween(a: { x: number; y: number }, b: { x: number; y: number }): Box {
  const x = clamp(Math.min(a.x, b.x))
  const y = clamp(Math.min(a.y, b.y))
  return { x, y, w: clamp(Math.max(a.x, b.x)) - x, h: clamp(Math.max(a.y, b.y)) - y }
}

export function cropSize(box: Box, mask: Mask, natural: { width: number; height: number }): { sx: number; sy: number; sw: number; sh: number } {
  let sw = Math.max(1, Math.round(box.w * natural.width))
  let sh = Math.max(1, Math.round(box.h * natural.height))
  let sx = Math.round(box.x * natural.width)
  let sy = Math.round(box.y * natural.height)
  if (mask === 'circle' || mask === 'square') {
    const side = Math.min(sw, sh)
    sx += Math.round((sw - side) / 2)
    sy += Math.round((sh - side) / 2)
    sw = side
    sh = side
  }
  return { sx, sy, sw, sh }
}

export function clipFor(context: CanvasRenderingContext2D, mask: Mask, width: number, height: number): void {
  if (mask === 'none' || mask === 'square') return
  context.beginPath()
  if (mask === 'circle') context.arc(width / 2, height / 2, Math.min(width, height) / 2, 0, Math.PI * 2)
  else context.roundRect(0, 0, width, height, Math.min(width, height) * 0.12)
  context.clip()
}

async function baked(src: string, box: Box, mask: Mask): Promise<Blob> {
  const image = new Image()
  image.src = src
  await image.decode()
  const { sx, sy, sw, sh } = cropSize(box, mask, { width: image.naturalWidth, height: image.naturalHeight })
  const canvas = document.createElement('canvas')
  canvas.width = sw
  canvas.height = sh
  const context = canvas.getContext('2d')
  if (!context) throw new Error('no canvas')
  clipFor(context, mask, sw, sh)
  context.drawImage(image, sx, sy, sw, sh, 0, 0, sw, sh)
  return new Promise((done, fail) => canvas.toBlob((blob) => (blob ? done(blob) : fail(new Error('no image'))), 'image/png'))
}

function useCroppable(): { id: string; name: string } | undefined {
  const editor = useBlockNoteEditor()
  return useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const blocks = e.getSelection()?.blocks ?? [e.getTextCursorPosition().block]
      const only = blocks.length === 1 ? (blocks[0] as unknown as { id: string; type: string; props: { url?: string; name?: string } }) : undefined
      return only?.type === 'image' && only.props.url ? { id: only.id, name: only.props.name ?? '' } : undefined
    },
  })
}

export function CropButton() {
  const Components = useComponentsContext()
  const editor = useBlockNoteEditor()
  const words = useEditorWords()
  const block = useCroppable()
  if (!Components || !block || !editor.isEditable) return null
  return (
    <Components.FormattingToolbar.Button
      className="bn-button"
      label={words.cropImage}
      mainTooltip={words.cropImage}
      icon={<span aria-hidden>⌗</span>}
      onClick={() => editor.prosemirrorView?.dom.ownerDocument.dispatchEvent(new CustomEvent(OPEN, { detail: block.id }))}
    />
  )
}

export function CropDialog({ frame, editor, upload }: { frame: RefObject<HTMLElement | null>; editor: PageEditor; upload: (file: File) => Promise<string> }) {
  const words = useEditorWords()
  const [asked, setAsked] = useState<{ block: string; src: string } | null>(null)
  const [box, setBox] = useState<Box>(WHOLE)
  const [mask, setMask] = useState<Mask>('none')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const from = useRef<{ x: number; y: number } | null>(null)
  const area = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const doc = frame.current?.ownerDocument
    if (!doc) return
    const open = (event: Event) => {
      const id = (event as CustomEvent<string>).detail
      const img = frame.current?.querySelector<HTMLImageElement>(`[data-node-type="blockContainer"][data-id="${CSS.escape(id)}"] img`)
      if (!img?.src) return
      setAsked({ block: id, src: img.src })
      setBox(WHOLE)
      setMask('none')
      setFailed(false)
    }
    doc.addEventListener(OPEN, open)
    return () => doc.removeEventListener(OPEN, open)
  }, [frame])
  if (!asked) return null
  const at = (event: PointerEvent<HTMLDivElement>) => {
    const r = area.current!.getBoundingClientRect()
    return { x: (event.clientX - r.left) / (r.width || 1), y: (event.clientY - r.top) / (r.height || 1) }
  }
  const apply = async () => {
    const target = editor.getBlock(asked.block)
    if (!target) return setAsked(null)
    setBusy(true)
    try {
      const blob = await baked(asked.src, box, mask)
      const name = `${String((target.props as { name?: string }).name || 'image').replace(/\.[a-z0-9]+$/i, '')}-cropped.png`
      const url = await upload(new File([blob], name, { type: 'image/png' }))
      editor.updateBlock(asked.block, { props: { url } } as never)
      setAsked(null)
    } finally {
      setBusy(false)
    }
  }
  const shape = mask === 'circle' ? '50%' : mask === 'rounded' ? '12%' : '0'
  return (
    <div className="image-crop" role="dialog" aria-modal="true" aria-label={words.cropImage}>
      <div
        ref={area}
        className="image-crop-area"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          from.current = at(e)
        }}
        onPointerMove={(e) => {
          if (from.current) setBox(boxBetween(from.current, at(e)))
        }}
        onPointerUp={() => {
          from.current = null
          setBox((now) => (now.w < SMALLEST || now.h < SMALLEST ? WHOLE : now))
        }}
      >
        <img src={asked.src} alt="" draggable={false} />
        <div className="image-crop-box" style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%`, borderRadius: shape }} />
      </div>
      <div className="image-crop-bar">
        <label className="action-button-row">
          <span>{words.imageMask}</span>
          <select value={mask} onChange={(e) => setMask(e.target.value as Mask)}>
            {MASKS.map((m) => (
              <option key={m} value={m}>
                {words[`imageMask_${m}`]}
              </option>
            ))}
          </select>
        </label>
        <span className="template-button-hint">{failed ? words.failed : words.cropHint}</span>
        <button type="button" className="head-button" onClick={() => setAsked(null)}>
          {words.cancel}
        </button>
        <button type="button" className="head-button" disabled={busy} onClick={() => void apply().catch(() => setFailed(true))}>
          {words.cropApply}
        </button>
      </div>
    </div>
  )
}
