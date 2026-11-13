import { useEffect, useMemo, useRef, useState } from 'react'
import type { FileRef } from '@openbase/app-sdk'
import { useAction, useCollection } from '@openbase/app-sdk/react'
import { Canvas, EmptyState, Page, Pane, Split, notify } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { AREA_LIMITS, FORMATS } from '../../shared/catalog'
import type { AreaBounds, CardCanvasMessage, CardCanvasProps, CardMode, DownloadKind, Job } from '../canvas/card'
import { useCardScene } from '../card-scene'
import { CARDS_QUERY, errorText, PEOPLE_QUERY, type CardPatch, type CardRow } from '../data'
import { useLang, useStrings } from '../i18n'
import { BackPanel } from './card-back'
import { DesignPanel, type DesignTab } from './card-design'
import { FrontPanel } from './card-front'
import { SendPanel } from './card-send'

export type View = 'design' | 'front' | 'back' | 'send'
type Update = (id: string, patch: CardPatch) => Promise<unknown>

export type PublishOptions = { password?: string; removePassword?: boolean }
export type DownloadOptions = { kind: DownloadKind; message?: string; address?: string | null; name?: string }

/** What the panels of the editor share: the card, saving it, and the canvas's jobs. */
export type Editor = {
  card: CardRow
  scene: ReturnType<typeof useCardScene>
  save: (patch: CardPatch) => void
  base: string | null
  busy: Job['what'] | null
  selected: string | null
  select: (id: string | null) => void
  slot: number | null
  setSlot: (slot: number | null) => void
  publish: (options: PublishOptions) => void
  download: (options: DownloadOptions) => void
  paintSurroundings: () => void
  area: { brush: number; setBrush: (v: number) => void; strokes: number; undo: () => void; clear: () => void; repaint: (instruction: string) => void }
}

export function CardPage({ params }: { params: Record<string, string> }) {
  const t = useStrings()
  const { items, loading, update } = useCollection(app, 'cards', CARDS_QUERY)
  const card = items.find((c) => c.id === params.id)
  if (!card) return <Page title={t.titles.card}>{loading ? null : <EmptyState icon="gift" title={t.common.notFound} />}</Page>
  return <CardEditor key={card.id} card={card} update={update as Update} />
}

function CardEditor({ card, update }: { card: CardRow; update: Update }) {
  const t = useStrings()
  const lang = useLang()
  const scene = useCardScene(card)
  const [view, setView] = useState<View>(card.artwork ? 'front' : 'design')
  const [designTab, setDesignTab] = useState<DesignTab>('idea')
  const [job, setJob] = useState<Job | null>(null)
  const [base, setBase] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [slot, setSlot] = useState<number | null>(null)
  const [brush, setBrush] = useState<number>(AREA_LIMITS.defaultBrush)
  const [strokes, setStrokes] = useState(0)
  const [clear, setClear] = useState(0)
  const [undo, setUndo] = useState(0)
  const pending = useRef<{ publish?: PublishOptions; instruction?: string; mask?: FileRef; area?: AreaBounds }>({})
  const composed = useRef<string | null>(null)

  const { update: updateElement } = useCollection(app, 'elements', { where: { card: card.id }, limit: 50 })
  const { update: updatePhoto } = useCollection(app, 'photos', { where: { card: card.id }, limit: 20 })
  const { items: people } = useCollection(app, 'recipients', PEOPLE_QUERY)
  const publishCard = useAction(app, 'publishCard')
  const repaintArea = useAction(app, 'repaintArea')
  const finishArea = useAction(app, 'finishArea')
  const paintSurroundings = useAction(app, 'paintSurroundings')

  const save = (patch: CardPatch) => {
    update(card.id, patch).catch((err: unknown) => void notify(errorText(t, err)))
  }
  const start = (next: Omit<Job, 'n'>) => setJob({ ...next, n: Date.now() } as Job)

  const composing = scene.composing
  const composeFiles = useMemo(() => {
    if (!composing?.raw || !composing.mask) return null
    const from = scene.versions.find((v) => v.id === composing.basedOn)
    return from?.image ? { base: from.image, raw: composing.raw, mask: composing.mask } : null
  }, [composing, scene.versions])
  useEffect(() => {
    if (!composing || !composeFiles || composed.current === composing.id) return
    composed.current = composing.id
    start({ what: 'compose', ...composeFiles })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [composing?.id, composeFiles])

  const fail = (err?: unknown) => {
    setJob(null)
    void notify(errorText(t, err))
  }

  const onSaved = async (m: Extract<CardCanvasMessage, { type: 'saved' }>) => {
    try {
      if (m.what === 'share') {
        setJob(null)
        await publishCard.run({ card: card.id, front: m.file, ...pending.current.publish })
        void notify(t.send.shared)
      } else if (m.what === 'download') {
        setJob(null)
        save({ print: m.file })
        void notify(t.send.ready)
      } else if (m.what === 'mask') {
        pending.current.mask = m.file
        pending.current.area = m.area
        start({ what: 'guide' })
      } else if (m.what === 'guide') {
        setJob(null)
        const { mask, area, instruction } = pending.current
        if (!mask || !area || !instruction) return
        await repaintArea.run({ card: card.id, instruction, mask, guide: m.file, ...area })
        setClear((n) => n + 1)
        setDesignTab('versions')
      } else if (m.what === 'surroundings') {
        setJob(null)
        await paintSurroundings.run({ card: card.id, guide: m.file })
      } else if (m.what === 'compose' && composing) {
        setJob(null)
        await finishArea.run({ artwork: composing.id, image: m.file })
      }
    } catch (err) {
      fail(err)
    }
  }

  const onMessage = (m: CardCanvasMessage) => {
    if (m.type === 'base') setBase(m.url)
    else if (m.type === 'select') setSelected(m.id)
    else if (m.type === 'strokes') setStrokes(m.count)
    else if (m.type === 'frame') {
      setSlot(m.slot)
      setView('design')
    } else if (m.type === 'layer') updateElement(m.id, m.patch).catch(() => void notify(t.common.error))
    else if (m.type === 'photo') {
      const photo = scene.photos.find((p) => p.slot === m.slot)
      if (photo) updatePhoto(photo.id, m.patch).catch(() => void notify(t.common.error))
    } else if (m.type === 'failed') fail()
    else void onSaved(m)
  }

  const saveTo =
    job?.what === 'share'
      ? { collection: 'publications', field: 'front' }
      : job?.what === 'download'
        ? { collection: 'cards', field: 'print' }
        : job?.what === 'mask'
          ? { collection: 'artworks', field: 'mask' }
          : job?.what === 'compose'
            ? { collection: 'artworks', field: 'image' }
            : { collection: 'artworks', field: 'guide' }

  const editor: Editor = {
    card,
    scene,
    save,
    base,
    busy: job?.what ?? null,
    selected,
    select: setSelected,
    slot,
    setSlot,
    publish: (options) => {
      pending.current.publish = options
      start({ what: 'share' })
    },
    download: (options) => start({ what: 'download', ...options }),
    paintSurroundings: () => start({ what: 'surroundings' }),
    area: {
      brush,
      setBrush,
      strokes,
      undo: () => setUndo((n) => n + 1),
      clear: () => setClear((n) => n + 1),
      repaint: (instruction) => {
        pending.current.instruction = instruction
        start({ what: 'mask' })
      },
    },
  }

  const mode: CardMode = view === 'design' ? (designTab === 'area' && card.kind === 'illustration' && scene.shown ? 'area' : 'front') : view === 'send' ? 'flip' : view
  const files = [...scene.files, ...(composeFiles ? [composeFiles.base, composeFiles.raw, composeFiles.mask] : [])]
  const props: CardCanvasProps = {
    ...scene.canvas,
    mode,
    selected: view === 'front' ? selected : null,
    brush,
    clear,
    undo,
    job,
    labels: {
      empty: card.kind === 'photo' ? '' : t.library.noArtwork,
      working: composing ? t.design.setting : t.design.working,
      seconds: t.design.seconds,
      almost: t.design.almost,
      emptyFrame: t.design.photos,
      turn: t.shared.turn,
      front: t.shared.front,
      back: t.shared.back,
      area: t.design.tabs.area ?? '',
    },
  }

  return (
    <Page
      title={card.title ?? t.titles.card}
      subtitle={[scene.campaign?.name ?? people.find((p) => p.id === card.recipient)?.name, FORMATS[card.format].label[lang]].filter(Boolean).join(' · ')}
      width="full"
      icon="gift"
      views={[
        { value: 'design', label: t.views.design, icon: 'sparkles' },
        { value: 'front', label: t.views.front, icon: 'type' },
        { value: 'back', label: t.views.back, icon: 'pen' },
        { value: 'send', label: t.views.send, icon: 'send' },
      ]}
      view={view}
      onViewChange={(v) => setView(v as View)}
    >
      <Split sizes={[40, 60]} resizable fill>
        <Pane minSize={30} label={t.views[view]}>
          {view === 'design' ? (
            <DesignPanel editor={editor} tab={designTab} setTab={setDesignTab} />
          ) : view === 'front' ? (
            <FrontPanel editor={editor} />
          ) : view === 'back' ? (
            <BackPanel editor={editor} />
          ) : (
            <SendPanel editor={editor} />
          )}
        </Pane>
        <Pane minSize={36} label={t.titles.card}>
          <Canvas<CardCanvasProps, CardCanvasMessage> entry="card" fill bare label={card.title ?? t.titles.card} props={props} files={files} saveTo={saveTo} onMessage={onMessage} />
        </Pane>
      </Split>
    </Page>
  )
}
