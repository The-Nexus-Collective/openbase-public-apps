import type { FileRef } from '@openbase/app-sdk'
import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react'
import { useDismiss } from './blocks'
import { CoverPicker, coverPicture, IconPicker, randomCover, randomEmoji, useCoverDrag, type CustomEmoji } from './pickers'
import { useWords } from './words'

export type Head = {
  title: string
  icon: string | null
  iconImage: string | null
  cover: string | null
  coverY?: number | null
  emoji?: CustomEmoji[]
  mayChange: boolean
  fresh?: boolean
}

export type HeadMessage =
  | { type: 'title'; title: string }
  | { type: 'icon'; icon: string }
  | { type: 'iconFile'; file: FileRef }
  | { type: 'coverFile'; file: FileRef }
  | { type: 'removeCover' }
  | { type: 'coverY'; y: number }
  | { type: 'coverLink'; url: string }
  | { type: 'manageEmoji' }

type Props = {
  head: Head
  files: FileRef[]
  readFile: (file: FileRef) => Promise<Blob>
  saveFile: (data: Blob, name: string) => Promise<FileRef>
  emit: (message: HeadMessage) => void
  onEnter: () => void
}

const TITLE_WAIT_MS = 800
const PICTURES = 'image/png,image/jpeg,image/gif,image/webp'

function useFileUrl(id: string | null, files: FileRef[], readFile: Props['readFile']): string | null {
  const [url, setUrl] = useState<string | null>(null)
  const file = id ? (files.find((f) => f.id === id) ?? null) : null
  useEffect(() => {
    if (!file) {
      setUrl(null)
      return
    }
    let live = true
    let made: string | null = null
    void readFile(file).then(
      (blob) => {
        made = URL.createObjectURL(blob)
        if (live) setUrl(made)
        else URL.revokeObjectURL(made)
      },
      () => live && setUrl(null),
    )
    return () => {
      live = false
      if (made) URL.revokeObjectURL(made)
    }
  }, [file?.id])
  return url
}

function useFileUrls(ids: string[], files: FileRef[], readFile: Props['readFile']): Record<string, string> {
  const [urls, setUrls] = useState<Record<string, string>>({})
  const key = ids.join()
  useEffect(() => {
    let live = true
    const made: string[] = []
    void Promise.all(
      ids.map(async (id) => {
        const file = files.find((f) => f.id === id)
        if (!file) return null
        const url = URL.createObjectURL(await readFile(file))
        made.push(url)
        return [id, url] as const
      }),
    ).then(
      (pairs) => {
        if (live) setUrls(Object.fromEntries(pairs.filter((p): p is readonly [string, string] => p !== null)))
      },
      () => {},
    )
    return () => {
      live = false
      for (const url of made) URL.revokeObjectURL(url)
    }
  }, [key])
  return urls
}

function Title({ head, emit, onEnter }: Pick<Props, 'head' | 'emit' | 'onEnter'>) {
  const words = useWords()
  const shown = (title: string) => (title === words.untitled ? '' : title)
  const [value, setValue] = useState(shown(head.title))
  const focused = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const sent = useRef(head.title)

  useEffect(() => {
    if (!focused.current) {
      setValue(shown(head.title))
      sent.current = head.title
    }
  }, [head.title])

  useEffect(() => {
    if (!head.fresh) return
    area.current?.focus()
    area.current?.select()
  }, [head.fresh])

  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    let width = -1
    const fit = () => {
      width = el.clientWidth
      el.style.height = 'auto'
      el.style.height = `${el.scrollHeight}px`
    }
    fit()
    // Opening the sidebar and switching page layouts can wrap an unchanged title.
    const observer = new ResizeObserver(() => {
      if (el.clientWidth !== width) fit()
    })
    observer.observe(el)
    document.fonts?.addEventListener('loadingdone', fit)
    return () => {
      observer.disconnect()
      document.fonts?.removeEventListener('loadingdone', fit)
    }
  }, [value, head.mayChange])

  const send = (text: string) => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    const title = text.replace(/\s+/g, ' ').trim()
    if (!title || title === sent.current) return
    sent.current = title
    emit({ type: 'title', title })
  }

  const change = (event: ChangeEvent<HTMLTextAreaElement>) => {
    const next = event.target.value.replace(/\n/g, '')
    setValue(next)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => send(next), TITLE_WAIT_MS)
  }

  const key = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    event.preventDefault()
    send(value)
    onEnter()
  }

  if (!head.mayChange) return <h1 className="page-title">{head.title || words.untitled}</h1>
  return (
    <textarea
      ref={area}
      className="page-title"
      rows={1}
      value={value}
      placeholder={words.untitled}
      aria-label={words.untitled}
      maxLength={300}
      onFocus={() => {
        focused.current = true
      }}
      onBlur={() => {
        focused.current = false
        send(value)
      }}
      onChange={change}
      onKeyDown={key}
    />
  )
}

export function PageHead({ head, files, readFile, saveFile, emit, onEnter }: Props) {
  const words = useWords()
  const cover = useFileUrl(head.cover, files, readFile)
  const iconImage = useFileUrl(head.iconImage, files, readFile)
  const [picking, setPicking] = useState(false)
  const [covering, setCovering] = useState(false)
  const [moving, setMoving] = useState(false)
  const [busy, setBusy] = useState(false)
  const iconRef = useDismiss(picking, () => setPicking(false))
  const coverRef = useDismiss(covering, () => setCovering(false))
  const coverInput = useRef<HTMLInputElement>(null)
  const iconInput = useRef<HTMLInputElement>(null)
  const hasIcon = Boolean(head.icon || head.iconImage)
  const custom = head.emoji ?? []
  const customUrls = useFileUrls(picking ? custom.map((e) => e.file) : [], files, readFile)
  const position = useCoverDrag(head.coverY ?? 50, (y) => emit({ type: 'coverY', y }))

  const saved = async (blob: Blob, name: string, as: 'coverFile' | 'iconFile') => {
    setBusy(true)
    try {
      const file = await saveFile(blob, name)
      emit({ type: as, file })
    } finally {
      setBusy(false)
      setPicking(false)
      setCovering(false)
    }
  }

  const upload = async (event: ChangeEvent<HTMLInputElement>, as: 'coverFile' | 'iconFile') => {
    const picked = event.target.files?.[0]
    event.target.value = ''
    if (picked) await saved(picked, picked.name, as)
  }

  const fillCover = (fill: string | [string, string]) => void coverPicture(fill).then((blob) => saved(blob, 'cover.png', 'coverFile'), () => {})

  const customIcon = (e: CustomEmoji) => {
    const file = files.find((f) => f.id === e.file)
    if (!file) return
    void readFile(file).then((blob) => saved(blob, `${e.name}.png`, 'iconFile'), () => {})
  }

  const iconChoice = picking ? (
    <div className="popover">
      <IconPicker
        hasIcon={hasIcon}
        busy={busy}
        custom={custom}
        customUrls={customUrls}
        onEmoji={(icon) => {
          emit({ type: 'icon', icon })
          setPicking(false)
        }}
        onCustom={customIcon}
        onIcon={(blob, name) => void saved(blob, name, 'iconFile')}
        onUpload={() => iconInput.current?.click()}
        onRemove={() => {
          emit({ type: 'icon', icon: '' })
          setPicking(false)
        }}
        onManageEmoji={() => {
          setPicking(false)
          emit({ type: 'manageEmoji' })
        }}
      />
    </div>
  ) : null

  const coverChoice = covering ? (
    <div className="popover cover-popover">
      <CoverPicker
        busy={busy}
        onFill={fillCover}
        onUpload={() => coverInput.current?.click()}
        onLink={(url) => {
          setCovering(false)
          emit({ type: 'coverLink', url })
        }}
        onRemove={() => {
          setCovering(false)
          emit({ type: 'removeCover' })
        }}
      />
    </div>
  ) : null

  return (
    <header className={`page-head${cover ? ' with-cover' : ''}${hasIcon ? ' with-icon' : ''}`}>
      {cover ? (
        <div className="page-cover-wrap" ref={coverRef}>
        <div className={`page-cover${moving ? ' moving' : ''}`}>
          <img src={cover} alt="" draggable={false} style={{ objectPosition: `50% ${moving ? position.y : (head.coverY ?? 50)}%` }} {...(moving ? position.handlers : {})} />
          {moving ? <p className="cover-hint">{words.dragToReposition}</p> : null}
          {head.mayChange ? (
            <div className={`cover-actions${moving || covering ? ' shown' : ''}`}>
              {moving ? (
                <>
                  <button type="button" className="head-button" onClick={() => {
                    position.save()
                    setMoving(false)
                  }}>
                    {words.savePosition}
                  </button>
                  <button type="button" className="head-button" onClick={() => {
                    position.setY(head.coverY ?? 50)
                    setMoving(false)
                  }}>
                    {words.cancelPosition}
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className="head-button" disabled={busy} onClick={() => setCovering((open) => !open)}>
                    {words.changeCover}
                  </button>
                  <button type="button" className="head-button" onClick={() => setMoving(true)}>
                    {words.reposition}
                  </button>
                </>
              )}
            </div>
          ) : null}
        </div>
          {coverChoice}
        </div>
      ) : null}
      <div className="page-head-body">
        {hasIcon ? (
          <div className="page-icon-wrap" ref={iconRef}>
            <button type="button" className="page-icon" aria-label={words.icon} disabled={!head.mayChange} onClick={() => setPicking((open) => !open)}>
              {iconImage ? <img src={iconImage} alt="" /> : head.icon}
            </button>
            {iconChoice}
          </div>
        ) : null}
        {head.mayChange ? (
          <div className="head-actions">
            {hasIcon ? null : (
              <button type="button" className="head-button" onClick={() => void randomEmoji().then((icon) => emit({ type: 'icon', icon }), () => {})}>
                {words.addIcon}
              </button>
            )}
            {cover ? null : (
              <button type="button" className="head-button" disabled={busy} onClick={() => fillCover(randomCover())}>
                {words.addCover}
              </button>
            )}
          </div>
        ) : null}
        <Title head={head} emit={emit} onEnter={onEnter} />
      </div>
      <input ref={coverInput} type="file" accept={PICTURES} hidden onChange={(e) => void upload(e, 'coverFile')} />
      <input ref={iconInput} type="file" accept={PICTURES} hidden onChange={(e) => void upload(e, 'iconFile')} />
    </header>
  )
}
