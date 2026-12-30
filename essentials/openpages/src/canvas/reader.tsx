import '@blocknote/core/fonts/inter.css'
import '@blocknote/mantine/style.css'
import './editor.css'
import './suggest-tabs.css'
import { de, en, no, pl } from '@blocknote/core/locales'
import { BlockNoteView } from '@blocknote/mantine'
import { useCreateBlockNote } from '@blocknote/react'
import type { FileRef } from '@openbase/app-sdk'
import type { CanvasComponentProps } from '@openbase/app-sdk/canvas'
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { parseEnvelope } from '../../shared/blocks/envelope'
import type { Block } from '../../shared/blocks/types'
import { cardFile, isPageLink, linkedFile, type PageFile } from './downloads'
import { pageFiles } from './files'
import { useBlockFocus } from './focus'
import { knownBlocks } from './newer'
import { schema, type PageEditor } from './schema'
import { WordsContext, wordsFor } from './words'
import { CloudFilesContext } from './cloud-file'

export type ReaderProps = { content: FileRef; fullWidth?: boolean; smallText?: boolean; font?: 'default' | 'serif' | 'mono'; focus?: { block: string; at: number } | null; outlined?: string[] }
export type ReaderMessage = { type: 'open'; slug: string } | { type: 'download'; file: PageFile }

type Props = CanvasComponentProps<ReaderProps, ReaderMessage>

const DICTIONARIES = { de, en, nb: no, no, pl }
const dictionaryOf = (locale: string) => Object.entries(DICTIONARIES).find(([key]) => key === locale.slice(0, 2).toLowerCase())?.[1] ?? en

export function Reader(props: Props) {
  const { readFile } = props
  const content = props.props?.content
  const [blocks, setBlocks] = useState<{ file: string; blocks: Block[] } | null>(null)
  useEffect(() => {
    if (!content) return
    let live = true
    readFile(content)
      .then((blob) => blob.text())
      .then(
        (text) => live && setBlocks({ file: content.id, blocks: knownBlocks(parseEnvelope(text)?.blocks ?? []) }),
        () => live && setBlocks({ file: content.id, blocks: [] }),
      )
    return () => {
      live = false
    }
  }, [content?.id])
  return blocks && blocks.file === content?.id ? <ReadOnly key={blocks.file} {...props} blocks={blocks.blocks} /> : null
}

function ReadOnly({ props, emit, context, files, readFile, blocks }: Props & { blocks: Block[] }) {
  const host = useRef({ files, readFile })
  host.current = { files, readFile }
  const [held] = useState(() =>
    pageFiles({
      files: () => host.current.files,
      readFile: (file) => host.current.readFile(file),
      saveFile: () => Promise.reject(new Error('read only')),
      stored: () => {},
      missing: () => {},
    }),
  )
  useEffect(() => () => held.release(), [held])
  const editor = useCreateBlockNote({
    schema,
    dictionary: dictionaryOf(context.locale),
    initialContent: blocks.length ? (blocks as never) : undefined,
    resolveFileUrl: (url: string) => held.resolve(url),
    links: { isValidLink: isPageLink },
  })
  const frame = useRef<HTMLDivElement>(null)
  useBlockFocus(frame, props?.focus ?? null)
  const outlined = (props?.outlined ?? []).join()
  useEffect(() => {
    const root = frame.current
    if (!root) return
    const ids = outlined ? outlined.split(',') : []
    for (const id of ids) root.querySelector(`[data-id="${CSS.escape(id)}"]`)?.classList.add('block-outlined')
    return () => {
      for (const el of root.querySelectorAll('.block-outlined')) el.classList.remove('block-outlined')
    }
  }, [outlined])
  const follow = (event: MouseEvent<HTMLDivElement>) => {
    const slug = (event.target as HTMLElement).closest<HTMLElement>('[data-page]')?.dataset.page
    if (slug) return emit({ type: 'open', slug })
    const file = linkedFile(event.target) ?? cardFile(event.target, editor as unknown as PageEditor)
    if (!file) return
    event.preventDefault()
    emit({ type: 'download', file })
  }
  return (
    <WordsContext.Provider value={wordsFor(context.locale)}>
      <CloudFilesContext.Provider value={{ files: [], locale: context.locale, live: false, ask: () => {} }}>
      <div ref={frame} className={`page${props?.fullWidth ? ' full-width' : ''}${props?.smallText ? ' small-text' : ''}${props?.font && props.font !== 'default' ? ` font-${props.font}` : ''}`} onClick={follow}>
        <BlockNoteView editor={editor} editable={false} theme={context.theme} emojiPicker={false} slashMenu={false} formattingToolbar={false} sideMenu={false} />
      </div>
      </CloudFilesContext.Provider>
    </WordsContext.Provider>
  )
}
