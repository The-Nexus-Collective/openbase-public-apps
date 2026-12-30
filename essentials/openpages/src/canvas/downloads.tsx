import { VALID_LINK_PROTOCOLS } from '@blocknote/core/extensions'
import { DeleteLinkButton, EditLinkButton, FileDownloadButton, LinkToolbar, useBlockNoteEditor, useComponentsContext, useDictionary, useEditorState, type LinkToolbarProps } from '@blocknote/react'
import type { PageEditor } from './schema'

export type PageFile = { id: string; name?: string }
type Download = (file: PageFile) => void

const PAGE_FILE = /^file:([\w-]+)$/

type Blocks = Pick<PageEditor, 'getBlock'>

export function pageFileOf(url: unknown, name?: unknown): PageFile | null {
  const id = typeof url === 'string' ? PAGE_FILE.exec(url)?.[1] : undefined
  if (!id) return null
  return { id, ...(typeof name === 'string' && name.trim() ? { name: name.trim().slice(0, 255) } : {}) }
}

export function isPageLink(url: string): boolean {
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url.replace(/[\s\u0000-\u001f\u180e\u200b-\u200f]/g, ''))?.[1]?.toLowerCase()
  return PAGE_FILE.test(url) || !scheme || VALID_LINK_PROTOCOLS.includes(scheme)
}

export function linkedFile(target: EventTarget | null): PageFile | null {
  const link = target instanceof Element ? target.closest('a[href^="file:"]') : null
  return link ? pageFileOf(link.getAttribute('href')) : null
}

export function cardFile(target: EventTarget | null, editor: Blocks): PageFile | null {
  const card = target instanceof Element ? target.closest('[data-content-type="file"]') : null
  const id = card?.closest('[data-id]')?.getAttribute('data-id')
  const props = id ? (editor.getBlock(id)?.props as { url?: unknown; name?: unknown } | undefined) : undefined
  return pageFileOf(props?.url, props?.name)
}

export function followLink(event: MouseEvent, download: Download): boolean {
  const file = linkedFile(event.target)
  const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null
  if (file) download(file)
  else if (link) window.open(link.href, link.target)
  return Boolean(link)
}

export function DownloadButton({ download }: { download: Download }) {
  const editor = useBlockNoteEditor() as unknown as PageEditor
  const Components = useComponentsContext()
  const words = useDictionary().formatting_toolbar.file_download.tooltip as Record<string, string>
  const block = useEditorState({
    editor: editor as never,
    selector: () => {
      const chosen = editor.getSelection()?.blocks ?? [editor.getTextCursorPosition().block]
      return chosen.length === 1 ? chosen[0]! : null
    },
  }) as { type: string; props: { url?: unknown; name?: unknown } } | null
  const file = pageFileOf(block?.props.url, block?.props.name)
  if (!block || !file || !Components) return <FileDownloadButton />
  const label = words[block.type] ?? words.file!
  return <Components.FormattingToolbar.Button className="bn-button" label={label} mainTooltip={label} icon={<DownloadIcon />} onClick={() => download(file)} />
}

export function FileLinkToolbar({ download, ...props }: LinkToolbarProps & { download: Download }) {
  const Components = useComponentsContext()
  const words = useDictionary().formatting_toolbar.file_download.tooltip as Record<string, string>
  const file = pageFileOf(props.url)
  if (!file || !Components) return <LinkToolbar {...props} />
  return (
    <LinkToolbar {...props}>
      <EditLinkButton url={props.url} text={props.text} range={props.range} setToolbarOpen={props.setToolbarOpen} setToolbarPositionFrozen={props.setToolbarPositionFrozen} />
      <Components.LinkToolbar.Button className="bn-button" label={words.file!} mainTooltip={words.file!} isSelected={false} icon={<DownloadIcon />} onClick={() => download(file)} />
      <DeleteLinkButton range={props.range} setToolbarOpen={props.setToolbarOpen} />
    </LinkToolbar>
  )
}

function DownloadIcon() {
  return (
    <svg aria-hidden width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" />
    </svg>
  )
}
