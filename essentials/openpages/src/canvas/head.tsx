import type { FileRef } from '@openbase/app-sdk'
import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react'
import { EmojiGrid, useDismiss } from './blocks'
import { useWords } from './words'

export type Head = {
  title: string
  icon: string | null
  iconImage: string | null
  cover: string | null
  mayChange: boolean
  fresh?: boolean
}

export type HeadMessage =
  | { type: 'title'; title: string }
  | { type: 'icon'; icon: string }
  | { type: 'iconFile'; file: FileRef }
  | { type: 'coverFile'; file: FileRef }
  | { type: 'removeCover' }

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

  useEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [value])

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
  const [busy, setBusy] = useState(false)
  const iconRef = useDismiss(picking, () => setPicking(false))
  const coverInput = useRef<HTMLInputElement>(null)
  const iconInput = useRef<HTMLInputElement>(null)
  const hasIcon = Boolean(head.icon || head.iconImage)

  const upload = async (event: ChangeEvent<HTMLInputElement>, as: 'coverFile' | 'iconFile') => {
    const picked = event.target.files?.[0]
    event.target.value = ''
    if (!picked) return
    setBusy(true)
    try {
      const file = await saveFile(picked, picked.name)
      emit({ type: as, file })
    } finally {
      setBusy(false)
      setPicking(false)
    }
  }

  const iconChoice = picking ? (
    <div className="popover">
      <EmojiGrid
        onPick={(icon) => {
          emit({ type: 'icon', icon })
          setPicking(false)
        }}
        extra={
          <div className="emoji-actions">
            <button type="button" className="head-button" onClick={() => iconInput.current?.click()} disabled={busy}>
              {words.uploadPicture}
            </button>
            {hasIcon ? (
              <button
                type="button"
                className="head-button"
                onClick={() => {
                  emit({ type: 'icon', icon: '' })
                  setPicking(false)
                }}
              >
                {words.removeIcon}
              </button>
            ) : null}
          </div>
        }
      />
    </div>
  ) : null

  return (
    <header className={`page-head${cover ? ' with-cover' : ''}${hasIcon ? ' with-icon' : ''}`}>
      {cover ? (
        <div className="page-cover">
          <img src={cover} alt="" />
          {head.mayChange ? (
            <div className="cover-actions">
              <button type="button" className="head-button" disabled={busy} onClick={() => coverInput.current?.click()}>
                {words.changeCover}
              </button>
              <button type="button" className="head-button" onClick={() => emit({ type: 'removeCover' })}>
                {words.removeCover}
              </button>
            </div>
          ) : null}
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
          <div className="head-actions" ref={hasIcon ? undefined : iconRef}>
            {hasIcon ? null : (
              <button type="button" className="head-button" onClick={() => setPicking((open) => !open)}>
                {words.addIcon}
              </button>
            )}
            {cover ? null : (
              <button type="button" className="head-button" disabled={busy} onClick={() => coverInput.current?.click()}>
                {words.addCover}
              </button>
            )}
            {hasIcon ? null : iconChoice}
          </div>
        ) : null}
        <Title head={head} emit={emit} onEnter={onEnter} />
      </div>
      <input ref={coverInput} type="file" accept={PICTURES} hidden onChange={(e) => void upload(e, 'coverFile')} />
      <input ref={iconInput} type="file" accept={PICTURES} hidden onChange={(e) => void upload(e, 'iconFile')} />
    </header>
  )
}
