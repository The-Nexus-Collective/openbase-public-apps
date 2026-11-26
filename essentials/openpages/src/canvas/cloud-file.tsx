import { createContext, useContext, useEffect, useState, type KeyboardEvent } from 'react'
import { CLOUD_LABELS, cloudConnectorOf, cloudIcon, cloudName, type CloudConnector } from '../../shared/cloud-files'
import { useWords } from './words'

export type CloudCard = {
  state: 'found' | 'not_connected' | 'no_access' | 'unsupported'
  connector: string | null
  url: string
  name: string
  kind: 'file' | 'folder'
  mediaType: string | null
  owner: string | null
  modifiedAt: string | null
  size: number | null
}

type Editor = { isEditable: boolean; updateBlock(block: { id: string }, update: { props: Record<string, string> }): void }
type Props = { block: { id: string; type: string; props: Record<string, string> }; editor: Editor }

export const CloudFilesContext = createContext<{ files: CloudCard[]; locale: string; live: boolean; ask: (url: string) => void }>({ files: [], locale: 'en', live: false, ask: () => {} })

const fill = (template: string, values: Record<string, string>) => template.replace(/\{(\w+)\}/g, (all, key: string) => values[key] ?? all)
const label = (connector: string | null) => (connector && connector in CLOUD_LABELS ? CLOUD_LABELS[connector as CloudConnector] : '')

function day(iso: string, locale: string): string {
  const at = Date.parse(iso)
  if (Number.isNaN(at)) return ''
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(at)
  } catch {
    return iso.slice(0, 10)
  }
}

export function cloudProps(card: CloudCard): Record<string, string> {
  return { connector: card.connector ?? '', name: card.name, kind: card.kind, mediaType: card.mediaType ?? '', owner: card.owner ?? '', modified: card.modifiedAt ?? '' }
}

export function CloudFileBlock({ block, editor }: Props) {
  const words = useWords()
  const { files, locale, live, ask } = useContext(CloudFilesContext)
  const [draft, setDraft] = useState('')
  const url = block.props.url ?? ''
  const card = files.find((f) => f.url === url) ?? null
  useEffect(() => {
    if (url) ask(url)
  }, [url])
  useEffect(() => {
    if (!card || card.state !== 'found' || !editor.isEditable) return
    const next = cloudProps(card)
    if (Object.entries(next).some(([k, v]) => (block.props[k] ?? '') !== v)) editor.updateBlock(block, { props: next })
  }, [card?.name, card?.owner, card?.modifiedAt, card?.kind, card?.mediaType, editor.isEditable])
  if (!url) {
    if (!editor.isEditable) return <div className="cloud-file cloud-file-empty" contentEditable={false} />
    const keep = (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key !== 'Enter') return
      event.preventDefault()
      const value = draft.trim()
      if (!cloudConnectorOf(value)) return
      editor.updateBlock(block, { props: { url: value, connector: cloudConnectorOf(value) ?? '', name: cloudName(value) } })
    }
    return (
      <div className="cloud-file cloud-file-empty" contentEditable={false}>
        <input className="bookmark-input" type="url" value={draft} placeholder={words.cloudPaste} aria-label={words.cloudFile} onChange={(e) => setDraft(e.target.value)} onKeyDown={keep} />
      </div>
    )
  }
  const connector = card?.connector || block.props.connector || cloudConnectorOf(url)
  const name = (card?.state === 'found' ? card.name : block.props.name) || cloudName(url)
  const kind = card?.state === 'found' ? card.kind : block.props.kind
  const mediaType = card?.state === 'found' ? card.mediaType : block.props.mediaType || null
  const owner = card?.state === 'found' ? card.owner : block.props.owner || null
  const modified = card?.state === 'found' ? card.modifiedAt : block.props.modified || null
  const details = [label(connector), owner ? fill(words.cloudBy, { name: owner }) : '', modified ? fill(words.cloudEdited, { date: day(modified, locale) }) : ''].filter(Boolean)
  const note = card?.state === 'not_connected' ? fill(words.cloudNotConnected, { service: label(connector) || words.cloudFile }) : card?.state === 'no_access' ? words.cloudNoAccess : card || !live ? '' : words.cloudLoading
  return (
    <div className="cloud-file cloud-file-card" contentEditable={false} data-state={card?.state ?? 'loading'}>
      <span className="cloud-file-icon" aria-hidden>
        {cloudIcon({ kind, mediaType, name })}
      </span>
      <div className="cloud-file-text">
        <span className="cloud-file-name">{name}</span>
        {details.length ? <span className="cloud-file-details">{details.join(' · ')}</span> : null}
        {note ? <span className="cloud-file-note">{note}</span> : null}
      </div>
      <a className="cloud-file-open" href={url} target="_blank" rel="noopener noreferrer">
        {words.cloudOpen}
      </a>
    </div>
  )
}
