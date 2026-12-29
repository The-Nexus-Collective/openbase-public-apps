import { f } from '@openbase/app-sdk'
import { createWorker, defineAction, pageSize } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { trialBalance, units, type Report } from '../shared/accounting'
import { source, label } from '../shared/strings'
import { directory, documentKey, partyName } from './directory'
import { access, clean, fail, guard, positive, sameSupplier } from './policy'
import { activeChart, chartActions } from './account-charts'
import { labeledJournal, namedAccounts } from './journal-numbers'
import { reconcileReceipt, receiptHistory } from './banking'
import { fromBill, parseLines, post, reverse } from './postings'
import { salesActions } from './sales'

const actions = {
  approveBill: {
    title: source('approveBill'),
    effect: 'write',
    description: 'Lock a supplier document and record its approval in the open period as an operator.',
  },
  createBook: {
    title: source('createBook'),
    effect: 'write',
    description: 'Create separate PLN books as an administrator, optionally linked to a legal entity.',
  },
  setAccess: {
    title: source('setAccess'),
    effect: 'write',
    description: 'Replace the operator and read-only reviewer lists as the book owner.',
  },
  openPeriod: {
    title: source('openPeriod'),
    effect: 'write',
    description: 'Open a unique calendar month for one book.',
  },
  closePeriod: {
    title: source('closePeriod'),
    effect: 'write',
    description: 'Close the period permanently, checking the same version as posting.',
  },
  registerBill: {
    title: source('registerBill'),
    effect: 'write',
    description: 'Register a supplier invoice or linked credit in PLN for approval with net and VAT amounts.',
  },
  postBill: {
    title: source('postBill'),
    effect: 'write',
    description: 'Post a registered supplier document once to expense, input VAT and supplier accounts.',
  },
  postEntry: {
    title: source('postEntry'),
    effect: 'write',
    description: 'Post a balanced opening or general entry in PLN. Keep the document reference on retry. Entries allow 2–20 lines, or 2–19 with a monthly journal number.',
  },
  reversePosting: {
    title: source('reversePosting'),
    effect: 'write',
    description: 'Reverse all lines of one posting once, preserving its source and recording the reason.',
  },
  periodList: {
    title: source('periodList'),
    effect: 'read',
    description: 'List the periods and available operations in one accessible book.',
  },
  report: {
    title: source('report'),
    effect: 'read',
    description: 'Read a journal page, supplier document statuses and the full trial balance for one month.',
  },
  partners: {
    title: source('partners'),
    effect: 'read',
    description: 'Find legal entities or organizations to link from their existing shared contracts.',
  },
} as const
const book = f.string({ required: true, ...label('book') })
const period = f.string({ required: true, ...label('period') })
const day = f.date({ required: true, ...label('day') })
const reference = f.string({ required: true, maxLength: 80, ...label('reference') })
const operation = f.string({ required: true, maxLength: 120, ...label('operation') })
const offset = f.number({ min: 0, integer: true })
const scope = { book, period }

const partners = defineAction(
  app,
  {
    ...actions.partners,
    input: { format: f.enum(['legal-entity@1', 'organization@1'] as const, { required: true }) },
  },
  async ({ format }, ctx) => {
    const { items } = await directory(ctx).list(format, { limit: pageSize(ctx, 50) })
    return items.filter((row) => row.name).map((row) => ({ value: row.ref, label: row.name }))
  },
)

const createBook = defineAction(
  app,
  {
    ...actions.createBook,
    input: {
      name: f.string({ required: true, maxLength: 100, ...label('name') }),
      entity: f.string({ ...label('entity'), maxLength: 300 }),
    },
  },
  async ({ name, entity }, ctx) => {
    if (ctx.user.role !== 'admin') return fail(ctx, 'denied', 403)
    if (!clean(name)) return fail(ctx, 'invalid')
    if (entity) {
      const source = await directory(ctx).get(entity)
      if (
        !source ||
        source.format !== 'legal-entity@1' ||
        ('currency' in source && source.currency && source.currency !== 'PLN')
      )
        return fail(ctx, 'invalid')
    }
    return ctx.db
      .collection('books')
      .insert({ name: clean(name), steward: ctx.user.id, operators: [ctx.user.id], ...(entity ? { entity } : {}) })
  },
)

const setAccess = defineAction(
  app,
  {
    ...actions.setAccess,
    input: {
      book,
      version: f.number({ integer: true, required: true }),
      operators: f.people(label('operators')),
      reviewers: f.people(label('reviewers')),
    },
  },
  async (input, ctx) => {
    const b = await access(ctx, input.book, true)
    if (b.steward !== ctx.user.id) return fail(ctx, 'denied', 403)
    const operators = [...new Set([b.steward, ...(input.operators ?? [])])]
    const reviewers = (input.reviewers ?? []).filter((id) => !operators.includes(id))
    if (b.version !== input.version) return fail(ctx, 'conflict', 409)
    if (operators.join() === b.operators.join() && reviewers.join() === (b.reviewers ?? []).join()) return b
    return ctx.db.collection('books').update(b.id, { operators, reviewers }, { expectedVersion: input.version })
  },
)

const openPeriod = defineAction(
  app,
  { ...actions.openPeriod, input: { book, month: f.string({ required: true, ...label('month') }) } },
  async ({ book, month }, ctx) => {
    await access(ctx, book, true)
    if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month)) return fail(ctx, 'invalid')
    return ctx.db.collection('periods').insert({ book, month, state: 'open' })
  },
)
const periodList = defineAction(
  app,
  { ...actions.periodList, input: { book, offset } },
  async ({ book, offset }, ctx) => {
    const b = await access(ctx, book)
    const size = pageSize(ctx, 36)
    const rows = await ctx.db
      .collection('periods')
      .list({ where: { book }, orderBy: { field: 'month', direction: 'desc' }, offset: offset ?? 0, limit: size + 1 })
    return {
      size,
      months: rows.slice(0, size),
      more: rows.length > size,
      operator: b.operators.includes(ctx.user.id),
    }
  },
)
const closePeriod = defineAction(
  app,
  { ...actions.closePeriod, input: { ...scope, version: f.number({ required: true, integer: true }) } },
  async ({ book, period, version }, ctx) => {
    const p = await guard(ctx, book, period)
    if (p.state !== 'open' || p.version !== version) return fail(ctx, 'conflict', 409)
    return ctx.db.collection('periods').transition(period, 'close', { expectedVersion: p.version })
  },
)

const registerBill = defineAction(
  app,
  {
    ...actions.registerBill,
    input: {
      ...scope,
      day,
      reference,
      supplier: f.string({ maxLength: 160, ...label('supplier') }),
      partner: f.string({ maxLength: 300, ...label('partner') }),
      net: f.money({ required: true, currency: 'PLN', ...label('net') }),
      vat: f.money({ required: true, currency: 'PLN', ...label('vat') }),
      original: f.string(label('original')),
      attachment: f.file(label('attachment')),
    },
  },
  async ({ book, period, day, reference, supplier, partner, net, vat, original, attachment }, ctx) => {
    const p = await guard(ctx, book, period)
    if (p.state !== 'open') return fail(ctx, 'locked', 409)
    if (
      day.slice(0, 7) !== p.month ||
      !clean(reference) ||
      !positive(net.amount) ||
      !positive(vat.amount) ||
      units(net.amount) <= 0n
    )
      return fail(ctx, 'invalid')
    const party = await partyName(ctx, partner, supplier)
    if (original) {
      const d = await ctx.db.collection('bills').get(original)
      if (
        !d ||
        d.original ||
        d.period !== period ||
        d.book !== book ||
        !sameSupplier(d, { partner, supplier: party }) ||
        d.day > day ||
        d.state !== 'locked'
      )
        return fail(ctx, 'badCredit')
    }
    const number = clean(reference).toLowerCase()
    const bills = ctx.db.collection('bills')
    // Old keys end with the same JSON number field but begin with the supplier's historical name.
    // Restrict the lookup by the immutable partner. The unique key also handles concurrent registrations.
    if (partner && await bills.count({ book, partner, identity: { contains: ',' + JSON.stringify(number) + ']' } }))
      return fail(ctx, 'conflict', 409)
    const identity = documentKey(partner, party, number)
    return bills.insert({
      book,
      period,
      day,
      reference: clean(reference),
      supplier: party,
      identity,
      net,
      vat,
      state: 'draft',
      ...(partner ? { partner } : {}),
      ...(original ? { original } : {}),
      ...(attachment ? { attachment } : {}),
    })
  },
)

const approveBill = defineAction(
  app,
  {
    ...actions.approveBill,
    input: {
      ...scope,
      source: f.string({ required: true, ...label('source') }),
      version: f.number({ required: true, integer: true }),
    },
  },
  async ({ book, period, source, version }, ctx) => {
    const p = await guard(ctx, book, period)
    if (p.state !== 'open') return fail(ctx, 'locked', 409)
    const bills = ctx.db.collection('bills')
    const d = await bills.get(source)
    if (!d || d.period !== period || d.book !== book) return fail(ctx, 'denied', 403)
    if (d.version !== version) return fail(ctx, 'conflict', 409)
    // A racing close may leave a locked draft. The receipt alone authorizes posting.
    if (d.state === 'locked' && (await ctx.db.collection('approvals').count({ source, period }))) return d
    const frozen = d.state === 'locked' ? d : await bills.transition(source, 'lock', { expectedVersion: version })
    await ctx.db
      .collection('periods')
      .transition(period, 'approve', {
        expectedVersion: p.version,
        entries: [{ collection: 'approvals', data: { source, period } }],
      })
    return frozen
  },
)

const postBill = defineAction(
  app,
  { ...actions.postBill, input: { ...scope, source: f.string({ required: true, ...label('source') }) } },
  async ({ book, period, source }, ctx) => {
    const p = await guard(ctx, book, period)
    const d = await ctx.db.collection('bills').get(source)
    if (!d || d.book !== book || d.period !== period) return fail(ctx, 'denied', 403)
    if (d.state !== 'locked' || !(await ctx.db.collection('approvals').count({ source, period })))
      return fail(ctx, 'needsApproval')
    return post(ctx, p, fromBill(d))
  },
)
const postEntry = defineAction(
  app,
  {
    ...actions.postEntry,
    input: {
      ...scope,
      day,
      reference,
      kind: f.enum(['opening', 'general'] as const, { required: true, ...label('kind') }),
      lines: f.json({ required: true, ...label('lines') }),
      expectedChart: f.string(label('companyChart')),
    },
  },
  async ({ book, period, day, reference, kind, lines, expectedChart }, ctx) => {
    const p = await guard(ctx, book, period)
    if (!Array.isArray(lines) || lines.length < 2 || lines.length > 20) return fail(ctx, 'limit')
    const settings = await activeChart(ctx, p)
    const checked = parseLines(lines, settings.accounts)
    if (!checked) return fail(ctx, 'invalid')
    return post(ctx, p, {
      operation: 'entry/' + clean(reference).toLowerCase(),
      day,
      reference: clean(reference),
      kind,
      lines: checked, settings, expectedChart,
    })
  },
)
const reversePosting = defineAction(
  app,
  {
    ...actions.reversePosting,
    input: { ...scope, operation, reason: f.string({ required: true, maxLength: 240, ...label('reason') }) },
  },
  async ({ book, period, operation, reason }, ctx) => reverse(ctx, await guard(ctx, book, period), operation, reason),
)

const report = defineAction(
  app,
  { ...actions.report, input: { ...scope, linesOffset: offset, billsOffset: offset } },
  async ({ book, period, linesOffset, billsOffset }, ctx): Promise<Report> => {
    const p = await guard(ctx, book, period, false)
    const ledger = ctx.db.collection('ledger')
    const size = pageSize(ctx, 30)
    const where = { book, period }
    const query = { where, orderBy: [{ field: 'createdAt', direction: 'desc' as const }], limit: size + 1 }
    const [postings, documents, groups, settings] = await Promise.all([
      ledger.list({ ...query, offset: linesOffset ?? 0 }),
      ctx.db.collection('bills').list({ ...query, offset: billsOffset ?? 0 }),
      ledger.balance({ where, groupBy: ['kind', 'account', 'debit'], sum: ['amount'] }),
      activeChart(ctx, p),
    ])
    const journal = postings.slice(0, size)
    const bills = documents.slice(0, size)
    const operations = [...new Set(journal.map((l) => l.operation))]
    const payments = operations.filter(id => id.startsWith('allocation/'))
    const [labeled, states, reversals, receipts, reconciled] = await Promise.all([
      labeledJournal(ctx, p, journal, settings),
      bills.length
        ? ledger.balance({
            where: { ...where, source: { in: bills.map((d) => d.id) } },
            groupBy: ['source', 'reversal'],
            sum: ['amount'],
          })
        : [],
      operations.length
        ? ledger.balance({
            where: { ...where, operation: { in: operations }, reversal: true },
            groupBy: ['operation'],
            sum: ['amount'],
          })
        : [],
      bills.length
        ? ctx.db
            .collection('approvals')
            .list({ where: { period, source: { in: bills.map((d) => d.id) } }, limit: size })
        : [],
      payments.length
        ? ctx.db.collection('bankDecisions').list({
            where: { ...where, kind: 'link', operation: { in: payments } }, limit: payments.length,
          })
        : [],
    ])
    return {
      size,
      period: p,
      accounts: namedAccounts(settings),
      journalPrefix: settings.journalPrefix,
      trial: trialBalance(groups),
      journal: labeled,
      moreLines: postings.length > size,
      moreBills: documents.length > size,
      reconciled: reconciled.map(d => d.operation),
      reversed: reversals.map((r) => String(r.group.operation)),
      bills: bills.map((d) => {
        const linked = states.filter((s) => s.group.source === d.id)
        return {
          ...d,
          status: linked.some((s) => s.group.reversal)
            ? 'reversed'
            : linked.length
              ? 'posted'
              : receipts.some((r) => r.source === d.id)
                ? 'approved'
                : 'draft',
        }
      }),
    }
  },
)

export default createWorker(app, {
  actions: {
    ...salesActions,
    ...chartActions,
    reconcileReceipt,
    receiptHistory,
    createBook,
    setAccess,
    openPeriod,
    periodList,
    closePeriod,
    registerBill,
    approveBill,
    postBill,
    postEntry,
    reversePosting,
    report,
    partners,
  },
})
