import type { TransitionEntry } from '@openbase/app-sdk'
import type { JournalNumber, Line, Period } from '../openbase.app'
import type { NamedAccount, Report } from '../shared/accounting'
import { chartAccountKey, groupPaths, type ChartVersion } from '../shared/chart-preview'
import type { Ctx } from './policy'

export function numberEntry(p: Period, operation: string, prefix: string, reversal: boolean): TransitionEntry {
  return { collection: 'journalNumbers', data: { book: p.book, period: p.id, operation, reversal, prefix } }
}

export function formattedNumber(p: Period, row: JournalNumber) {
  return [row.prefix, p.month, row.serial].join('/')
}

export async function numberFor(ctx: Ctx, p: Period, operation: string, reversal: boolean) {
  const [number] = await ctx.db.collection('journalNumbers').list({
    where: { book: p.book, period: p.id, operation, reversal }, limit: 1,
  })
  return number
}

export function namedAccounts(chart: ChartVersion): NamedAccount[] {
  const paths = groupPaths(chart.groups)
  return chart.accounts.map(({ code, name, namePl, group, inactive }) => ({
    code, name, namePl, ...(group ? { path: paths?.get(group) } : {}), ...(inactive ? { inactive } : {}),
  }))
}

export async function labeledJournal(ctx: Ctx, p: Period, lines: Line[], chart: ChartVersion): Promise<Report['journal']> {
  const operations = [...new Set(lines.filter(r => r.kind === 'opening' || r.kind === 'general').map(r => r.operation))]
  const numbers = operations.length && chart.journalPrefix ? await ctx.db.collection('journalNumbers').list({
    where: { book: p.book, period: p.id, operation: { in: operations } }, limit: operations.length * 2,
  }) : []
  const byCode = new Map(chart.accounts.map(a => [chartAccountKey(a.code), a]))
  return lines.map(line => {
    const number = numbers.find(row => row.operation === line.operation && row.reversal === line.reversal)
    const account = byCode.get(line.account)
    // Legacy postings predate editable labels. Their original import fields remain immutable.
    const postedAccount = account && {
      code: account.code, name: line.bookedName ?? account.attributes[0] ?? account.name,
      namePl: line.bookedName ? line.bookedNamePl ?? '' : account.attributes[1] ?? account.namePl,
      ...(line.bookedPath ? { path: line.bookedPath } : {}),
    }
    return {
      ...line,
      ...(number ? { journalNumber: formattedNumber(p, number) } : {}),
      ...(postedAccount ? { postedAccount } : {}),
    }
  })
}
