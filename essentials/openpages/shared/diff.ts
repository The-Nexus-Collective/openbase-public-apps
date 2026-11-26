import type { DiffPart } from '../openbase.app'

const CELLS_MAX = 400_000
const CONTEXT = 60

type Op = DiffPart['op']

function lcs(a: string[], b: string[]): { op: Op; text: string }[] {
  const n = a.length
  const m = b.length
  const table = new Uint32Array((n + 1) * (m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i * (m + 1) + j] = a[i] === b[j] ? table[(i + 1) * (m + 1) + j + 1]! + 1 : Math.max(table[(i + 1) * (m + 1) + j]!, table[i * (m + 1) + j + 1]!)
    }
  }
  const out: { op: Op; text: string }[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ op: 'same', text: a[i]! })
      i++
      j++
    } else if (table[(i + 1) * (m + 1) + j]! >= table[i * (m + 1) + j + 1]!) out.push({ op: 'removed', text: a[i++]! })
    else out.push({ op: 'added', text: b[j++]! })
  }
  while (i < n) out.push({ op: 'removed', text: a[i++]! })
  while (j < m) out.push({ op: 'added', text: b[j++]! })
  return out
}

function middle(a: string[], b: string[]): { op: Op; text: string }[] {
  if (a.length * b.length <= CELLS_MAX) return lcs(a, b)
  const lines = (tokens: string[]) => tokens.join('').split(/(?<=\n)/)
  const la = lines(a)
  const lb = lines(b)
  if (la.length * lb.length <= CELLS_MAX) return lcs(la, lb)
  return [{ op: 'removed', text: a.join('') }, { op: 'added', text: b.join('') }]
}

function merged(parts: { op: Op; text: string }[]): DiffPart[] {
  const out: DiffPart[] = []
  for (const p of parts) {
    if (!p.text) continue
    const last = out.at(-1)
    if (last && last.op === p.op) last.text += p.text
    else out.push({ op: p.op, text: p.text })
  }
  return out
}

export function diffText(before: string, after: string): DiffPart[] {
  if (before === after) return before ? [{ op: 'same', text: before }] : []
  const a = before.split(/(\s+)/).filter(Boolean)
  const b = after.split(/(\s+)/).filter(Boolean)
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  return merged([
    { op: 'same', text: a.slice(0, start).join('') },
    ...middle(a.slice(start, a.length - end), b.slice(start, b.length - end)),
    { op: 'same', text: a.slice(a.length - end).join('') },
  ])
}

export const changesIn = (parts: DiffPart[]): number => parts.filter((p, i) => p.op !== 'same' && (i === 0 || parts[i - 1]!.op === 'same')).length

export function aroundChanges(parts: DiffPart[], context = CONTEXT, max = 4_000): DiffPart[] {
  const out: DiffPart[] = []
  let size = 0
  for (let i = 0; i < parts.length && size < max; i++) {
    const p = parts[i]!
    let text = p.text
    if (p.op === 'same') {
      const first = i === 0
      const last = i === parts.length - 1
      if (first && text.length > context) text = `…${text.slice(-context)}`
      else if (last && text.length > context) text = `${text.slice(0, context)}…`
      else if (!first && !last && text.length > context * 2) text = `${text.slice(0, context)} … ${text.slice(-context)}`
    }
    text = text.slice(0, max - size)
    size += text.length
    out.push({ op: p.op, text })
  }
  return out
}

export const encodeDiff = (parts: DiffPart[]): string => parts.map((p) => (p.op === 'added' ? `{+${p.text}+}` : p.op === 'removed' ? `[-${p.text}-]` : p.text)).join('')

export function decodeDiff(text: string): DiffPart[] {
  const out: DiffPart[] = []
  let at = 0
  for (const m of text.matchAll(/\{\+([\s\S]*?)\+\}|\[-([\s\S]*?)-\]/g)) {
    if (m.index > at) out.push({ op: 'same', text: text.slice(at, m.index) })
    out.push(m[1] !== undefined ? { op: 'added', text: m[1] } : { op: 'removed', text: m[2] ?? '' })
    at = m.index + m[0].length
  }
  if (at < text.length) out.push({ op: 'same', text: text.slice(at) })
  return out
}
