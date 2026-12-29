import { readCsvGrid } from '@openbase/app-sdk/import'

const required = ['id', 'code', 'name']
const attributes = ['name', 'name@pl', 'account_type', 'tag_ids', 'reconcile', 'non_trade']
const supported = new Set(['id', 'code', ...attributes])

export type ChartAccount = {
  code: string
  externalId: string
  name: string
  namePl: string
  attributes: string[]
  group?: string
  inactive?: boolean
}
export type AccountGroups = Record<string, { name: string; parent: string }>
export type ChartVersion = {
  id: string
  revision: number
  accounts: ChartAccount[]
  groups: AccountGroups
  journalPrefix: string
}

// Group codes stay stable when a group moves. Reject missing parents and cycles before saving.
export function groupPaths(groups: AccountGroups) {
  const paths = new Map<string, string>()
  for (const code of Object.keys(groups)) {
    const chain = new Set<string>()
    let next = code
    while (next && !paths.has(next)) {
      if (!Object.hasOwn(groups, next) || chain.has(next)) return null
      chain.add(next)
      next = groups[next]!.parent
    }
    let path = paths.get(next) ?? ''
    for (const key of [...chain].reverse()) {
      path = [path, groups[key]!.name].filter(Boolean).join(' / ')
      paths.set(key, path)
    }
  }
  return paths
}
type SourceRow = ChartAccount & { line: number; malformed: boolean }

type Issue = 'invalidAccount' | 'duplicateCode' | 'duplicateExternalId' | 'codeTaken' | 'externalIdTaken' | 'changedAccount'
export type PreviewRow = Pick<SourceRow, 'line' | 'code' | 'externalId' | 'name' | 'namePl'> & {
  issues: Issue[]
  status: 'newAccount' | 'unchangedAccount' | 'blockedAccount'
}
export type ChartPreview =
  | { book: string; error: 'invalidChart' | 'invalidBaseline' }
  | { book: string; rows: PreviewRow[]; blocked: number; unchanged: number; added: number }

const clean = (value: string) => value.trim().normalize('NFC')

function parse(text: string): SourceRow[] | null {
  // The SDK accepts an unterminated quoted field, which could swallow later accounts.
  if ((text.match(/"/g)?.length ?? 0) % 2 !== 0) return null
  const grid = readCsvGrid(text)
  const first = grid.findIndex(row => row.some(value => value.trim()))
  const headers = grid[first]?.map(clean) ?? []
  if (new Set(headers).size !== headers.length || headers.some(key => !supported.has(key)) ||
      required.some(key => !headers.includes(key))) return null

  const rows: SourceRow[] = []
  for (const [index, cells] of grid.entries()) {
    if (index <= first || (cells.length === 1 && !cells[0]?.trim())) continue
    const get = (key: string) => clean(cells[headers.indexOf(key)] ?? '')
    const code = get('code')
    const externalId = get('id')
    const name = get('name')
    rows.push({
      line: index + 1, code, externalId, name, namePl: get('name@pl'), attributes: attributes.map(get),
      malformed: cells.length !== headers.length || !code || code.length > 80 || !externalId || !name || /[\u0000-\u001f]/u.test(code),
    })
  }
  return rows.length ? rows : null
}

// Keep the first occurrence and record all collisions before classifying even the first row.
function indexRows(rows: SourceRow[], field: 'code' | 'externalId') {
  const first = new Map<string, SourceRow>()
  const repeated = new Set<string>()
  for (const row of rows) {
    const key = row[field]
    if (!key) continue
    if (first.has(key)) repeated.add(key)
    else first.set(key, row)
  }
  return { first, repeated }
}

export function previewChart(book: string, text: string, snapshots: ReadonlyMap<string, string> = new Map()): ChartPreview {
  const incoming = parse(text)
  if (!book.trim() || !incoming) return { book, error: 'invalidChart' }
  const baseline = snapshots.get(book)
  const prior = baseline === undefined ? [] : parse(baseline)
  if (!prior || prior.some(row => row.malformed)) return { book, error: 'invalidBaseline' }
  return compare(book, incoming, prior)
}

export function previewSavedChart(book: string, text: string, accounts: ChartAccount[]):
  { error: 'invalidChart'; book: string } | { preview: ChartPreview; additions: ChartAccount[] } {
  const incoming = parse(text)
  if (!book.trim() || !incoming) return { error: 'invalidChart', book } as const
  const result = compare(book, incoming, accounts.map((a, i) => ({ ...a, line: i + 1, malformed: false })))
  if ('error' in result || result.blocked) return { preview: result, additions: [] }
  const additions = incoming.flatMap(({ line, malformed, ...row }, index) =>
    result.rows[index]?.status === 'newAccount' ? [row] : [])
  return { preview: result, additions }
}

export function chartAccountKey(code: string) {
  return 'account/' + code
}

export function accountName(row: Pick<ChartAccount, 'code' | 'name' | 'namePl'>, locale: string) {
  return row.code + ' · ' + (locale.split('-')[0] === 'pl' && row.namePl ? row.namePl : row.name)
}

function compare(book: string, incoming: SourceRow[], prior: SourceRow[]): ChartPreview {
  const codes = indexRows(prior, 'code')
  const ids = indexRows(prior, 'externalId')
  if (codes.repeated.size || ids.repeated.size) return { book, error: 'invalidBaseline' }

  const duplicateCodes = indexRows(incoming, 'code').repeated
  const duplicateIds = indexRows(incoming, 'externalId').repeated
  const rows = incoming.map((row): PreviewRow => {
    const { line, code, externalId, name, namePl } = row
    const issues: Issue[] = []
    if (row.malformed) issues.push('invalidAccount')
    if (duplicateCodes.has(code)) issues.push('duplicateCode')
    if (duplicateIds.has(externalId)) issues.push('duplicateExternalId')
    const byCode = codes.first.get(code)
    const byId = ids.first.get(externalId)
    if (byCode && byCode !== byId) issues.push('codeTaken')
    if (byId && byId !== byCode) issues.push('externalIdTaken')
    if (byCode && byCode === byId && row.attributes.some((value, i) => value !== byCode.attributes[i])) {
      issues.push('changedAccount')
    }
    const status = issues.length ? 'blockedAccount' : byCode ? 'unchangedAccount' : 'newAccount'
    return { line, code, externalId, name, namePl, issues, status }
  })
  const blocked = rows.filter(row => row.status === 'blockedAccount').length
  const unchanged = rows.filter(row => row.status === 'unchangedAccount').length
  return { book, rows, blocked, unchanged, added: rows.length - blocked - unchanged }
}
