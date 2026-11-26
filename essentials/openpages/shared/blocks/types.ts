export type Styles = Record<string, boolean | string>
export type StyledText = { type: 'text'; text: string; styles: Styles }
export type Link = { type: 'link'; href: string; content: StyledText[] }
export type PageMention = { type: 'pageMention'; props: { slug: string; label: string } }
export type PersonMention = { type: 'personMention'; props: { id: string; label: string } }
export type InlineEquation = { type: 'inlineEquation'; props: Record<string, never>; content: string }
export type DateMention = { type: 'dateMention'; props: { date: string; time?: string; id?: string; end?: string; format?: string; hours?: string; zone?: string } }
export type LinkMention = { type: 'linkMention'; props: { url: string; label: string; icon: string } }
export type GroupMention = { type: 'groupMention'; props: { id: string; label: string } }
export type Inline = StyledText | Link | PageMention | PersonMention | InlineEquation | DateMention | LinkMention | GroupMention

export type TableCell = { type: 'tableCell'; content: Inline[]; props: Props }
export type TableContent = { type: 'tableContent'; headerRows?: number; columnWidths?: (number | null)[]; rows: { cells: TableCell[] }[] }

export type Props = Record<string, string | number | boolean>
export type Block = { id: string; type: string; props: Props; content?: Inline[] | TableContent; children: Block[] }

export type Provenance = Record<string, string[]>
export type Edited = Record<string, { by: string; at: string }>
export type Envelope = { v: 1; blocks: Block[]; provenance: Provenance; edited?: Edited }

export const CONTENT_TYPE = 'application/json'
export const LIST_ITEMS = new Set(['bulletListItem', 'numberedListItem', 'checkListItem'])
