import { emojify, mrkdwn } from './teams'

/** Slack Block Kit as apps send it; read defensively, since any app may send anything. */
export type Block = Record<string, unknown> & { type?: string; block_id?: string }
export type Option = { value: string; label: string }

/** An element a person can use: a button, a choice, a date. */
export type Control = {
  blockId: string
  actionId: string
  type: 'button' | 'static_select' | 'overflow' | 'datepicker' | 'timepicker' | 'users_select' | 'conversations_select' | 'channels_select' | 'checkboxes' | 'radio_buttons'
  label: string
  value?: string
  url?: string
  style?: 'primary' | 'danger'
  options?: Option[]
  initial?: string
  /** A question to confirm before the click counts. */
  confirm?: { title: string; text: string; confirm: string; deny: string }
}

/** A field of a form (modal input block). */
export type Field = {
  blockId: string
  actionId: string
  type: 'plain_text_input' | 'number_input' | 'email_input' | 'url_input' | 'static_select' | 'multi_static_select' | 'datepicker' | 'timepicker' | 'checkboxes' | 'radio_buttons' | 'users_select' | 'multi_users_select' | 'conversations_select' | 'channels_select'
  label: string
  hint: string
  optional: boolean
  multiline: boolean
  placeholder: string
  options: Option[]
  initial: string | string[] | null
  dispatch: boolean
}

/** What a person entered in one element, as Slack reports it in `state.values`. */
export type Value =
  | { type: string; value: string | null }
  | { type: string; selected_option: { value: string; text: { type: 'plain_text'; text: string } } | null }
  | { type: string; selected_options: { value: string; text: { type: 'plain_text'; text: string } }[] }
  | { type: string; selected_date: string | null }
  | { type: string; selected_time: string | null }
  | { type: string; selected_user: string | null }
  | { type: string; selected_users: string[] }
  | { type: string; selected_conversation: string | null }
  | { type: string; selected_channel: string | null }

const str = (v: unknown) => (typeof v === 'string' ? v : '')
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? (v as unknown[]).map(obj) : [])

/** The text of a text object, plain or mrkdwn. */
export const textOf = (v: unknown): string => (typeof v === 'string' ? v : str(obj(v).text))

const md = (v: unknown) => {
  const t = obj(v)
  const raw = textOf(v)
  return emojify(t.type === 'plain_text' ? raw : mrkdwn(raw), false)
}

function optionsOf(v: unknown): Option[] {
  const groups = list(obj(v).option_groups)
  const all = groups.length ? groups.flatMap((g) => list(g.options)) : list(obj(v).options)
  return all.slice(0, 100).map((o) => ({ value: str(o.value).slice(0, 150), label: textOf(o.text).slice(0, 75) || str(o.value) })).filter((o) => o.value)
}

function richText(elements: unknown): string {
  const inline = (els: Record<string, unknown>[]): string =>
    els
      .map((e) => {
        const style = obj(e.style)
        let t = e.type === 'text' ? str(e.text) : e.type === 'link' ? `[${str(e.text) || str(e.url)}](${str(e.url)})` : e.type === 'emoji' ? `:${str(e.name)}:` : e.type === 'user' ? `@${str(e.user_id)}` : e.type === 'channel' ? `#${str(e.channel_id)}` : ''
        if (e.type === 'text' && t.trim()) {
          if (style.code) t = `\`${t}\``
          if (style.bold) t = `**${t}**`
          if (style.italic) t = `*${t}*`
          if (style.strike) t = `~~${t}~~`
        }
        return t
      })
      .join('')
  return list(elements)
    .map((part) => {
      if (part.type === 'rich_text_section') return inline(list(part.elements))
      if (part.type === 'rich_text_preformatted') return `\`\`\`\n${inline(list(part.elements))}\n\`\`\``
      if (part.type === 'rich_text_quote') return inline(list(part.elements)).split('\n').map((l) => `> ${l}`).join('\n')
      if (part.type === 'rich_text_list') return list(part.elements).map((item, i) => `${part.style === 'ordered' ? `${i + 1}.` : '-'} ${inline(list(item.elements))}`).join('\n')
      return ''
    })
    .filter(Boolean)
    .join('\n')
}

/** What blocks say, as Markdown: everything but the elements a person uses, which become controls. */
export function blocksText(blocks: unknown): string {
  const parts: string[] = []
  for (const b of list(blocks).slice(0, 50)) {
    if (b.type === 'header' && textOf(b.text)) parts.push(`**${md(b.text)}**`)
    else if (b.type === 'section') {
      if (textOf(b.text)) parts.push(md(b.text))
      const fields = list(b.fields).map(md).filter(Boolean)
      if (fields.length) parts.push(fields.join('\n'))
    } else if (b.type === 'context') {
      const line = list(b.elements).map((e) => (e.type === 'image' ? '' : md(e))).filter(Boolean).join(' · ')
      if (line) parts.push(`*${line}*`)
    } else if (b.type === 'divider') parts.push('---')
    else if (b.type === 'image' && /^https:\/\//.test(str(b.image_url))) parts.push(`[${textOf(b.title) || str(b.alt_text) || 'Bild'}](${str(b.image_url)})`)
    else if (b.type === 'rich_text') {
      const t = richText(b.elements)
      if (t) parts.push(t)
    }
  }
  return parts.join('\n\n').trim()
}

function controlOf(blockId: string, e: Record<string, unknown>): Control | null {
  const type = str(e.type) as Control['type']
  const actionId = str(e.action_id).slice(0, 255)
  if (!actionId) return null
  const c = obj(e.confirm)
  const confirm = textOf(c.title) || textOf(c.text) ? { confirm: { title: textOf(c.title), text: textOf(c.text), confirm: textOf(c.confirm) || 'OK', deny: textOf(c.deny) || 'Abbrechen' } } : {}
  const base = { blockId, actionId, ...confirm }
  if (type === 'button') {
    const style: Pick<Control, 'style'> = e.style === 'primary' || e.style === 'danger' ? { style: e.style } : {}
    return { ...base, type, label: textOf(e.text).slice(0, 75), ...(str(e.value) ? { value: str(e.value).slice(0, 2000) } : {}), ...(/^https?:\/\//.test(str(e.url)) ? { url: str(e.url) } : {}), ...style }
  }
  if (type === 'static_select' || type === 'overflow' || type === 'radio_buttons' || type === 'checkboxes') {
    const initial = str(obj(e.initial_option).value)
    return { ...base, type, label: textOf(e.placeholder) || (type === 'overflow' ? '…' : ''), options: optionsOf(e), ...(initial ? { initial } : {}) }
  }
  if (type === 'datepicker') return { ...base, type, label: textOf(e.placeholder), ...(str(e.initial_date) ? { initial: str(e.initial_date) } : {}) }
  if (type === 'timepicker') return { ...base, type, label: textOf(e.placeholder), ...(str(e.initial_time) ? { initial: str(e.initial_time) } : {}) }
  if (type === 'users_select' || type === 'conversations_select' || type === 'channels_select') return { ...base, type, label: textOf(e.placeholder) }
  return null
}

/** The buttons, choices and dates of `actions` blocks and of section accessories. */
export function blockControls(blocks: unknown): Control[] {
  const out: Control[] = []
  for (const [i, b] of list(blocks).slice(0, 50).entries()) {
    const blockId = str(b.block_id) || `b${i}`
    if (b.type === 'actions') for (const e of list(b.elements).slice(0, 25)) {
      const c = controlOf(blockId, e)
      if (c) out.push(c)
    }
    if (b.type === 'section' && b.accessory) {
      const c = controlOf(blockId, obj(b.accessory))
      if (c) out.push(c)
    }
  }
  return out
}

const FIELD_TYPES: Field['type'][] = ['plain_text_input', 'number_input', 'email_input', 'url_input', 'static_select', 'multi_static_select', 'datepicker', 'timepicker', 'checkboxes', 'radio_buttons', 'users_select', 'multi_users_select', 'conversations_select', 'channels_select']

/** The input blocks of a form, in order. */
export function viewFields(blocks: unknown): Field[] {
  const out: Field[] = []
  for (const [i, b] of list(blocks).slice(0, 100).entries()) {
    if (b.type !== 'input') continue
    const e = obj(b.element)
    const type = str(e.type) as Field['type']
    if (!FIELD_TYPES.includes(type)) continue
    const many = list(e.initial_options).map((o) => str(o.value)).filter(Boolean)
    const initial =
      str(e.initial_value) || str(obj(e.initial_option).value) || str(e.initial_date) || str(e.initial_time) || str(e.initial_user) || str(e.initial_conversation) || str(e.initial_channel) || (many.length ? many : null) || (Array.isArray(e.initial_users) ? (e.initial_users as string[]) : null)
    out.push({
      blockId: str(b.block_id) || `b${i}`,
      actionId: str(e.action_id) || `a${i}`,
      type,
      label: textOf(b.label).slice(0, 2000),
      hint: textOf(b.hint).slice(0, 2000),
      optional: b.optional === true,
      multiline: e.multiline === true,
      placeholder: textOf(e.placeholder).slice(0, 150),
      options: optionsOf(e),
      initial: initial || null,
      dispatch: b.dispatch_action === true,
    })
  }
  return out
}

/** The text and buttons of a form outside its fields. */
export function viewText(blocks: unknown): string {
  return blocksText(list(blocks).filter((b) => b.type !== 'input'))
}

/** What was entered in one field, as Slack reports it; `raw` is the string or strings the form kept. */
export function valueOf(type: string, raw: string | string[] | null | undefined, options: Option[] = []): Value {
  const one = Array.isArray(raw) ? raw[0] ?? '' : raw ?? ''
  const many = Array.isArray(raw) ? raw : raw ? [raw] : []
  const option = (v: string) => ({ value: v, text: { type: 'plain_text' as const, text: options.find((o) => o.value === v)?.label ?? v } })
  switch (type) {
    case 'static_select':
    case 'radio_buttons':
    case 'overflow':
      return { type, selected_option: one ? option(one) : null }
    case 'multi_static_select':
    case 'checkboxes':
      return { type, selected_options: many.map(option) }
    case 'datepicker':
      return { type, selected_date: one || null }
    case 'timepicker':
      return { type, selected_time: one || null }
    case 'users_select':
      return { type, selected_user: one || null }
    case 'multi_users_select':
      return { type, selected_users: many }
    case 'conversations_select':
      return { type, selected_conversation: one || null }
    case 'channels_select':
      return { type, selected_channel: one || null }
    default:
      return { type, value: one || null }
  }
}
