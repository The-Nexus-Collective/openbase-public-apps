import { defineApp, defineCollection, f, type RecordOf } from '@openbase/app-sdk'
import { label, source } from './shared/strings'

const books = defineCollection({
  ...label('books'),
  classification: 'internal',
  writes: 'actions',
  access: { read: ['field:operators', 'field:reviewers'], write: ['field:operators'] },
  unique: [['name'], ['entity']],
  fields: {
    name: f.string({ ...label('name'), maxLength: 100, required: true }),
    entity: f.string({ ...label('entity'), maxLength: 300 }),
    steward: f.person({ ...label('steward'), required: true }),
    operators: f.people({ ...label('operators'), required: true }),
    reviewers: f.people({ ...label('reviewers') }),
  },
})

const accountCharts = defineCollection({
  ...label('accountCharts'), classification: 'tax', access: 'actions-only', writes: 'actions',
  guarantees: { revision: true }, unique: [['book', 'revision']],
  fields: {
    book: f.ref('books', { ...label('book'), required: true, onDelete: 'restrict' }),
    revision: f.number({ ...label('chartRevision'), required: true, min: 1, integer: true }),
    accounts: f.json({ ...label('companyChart'), required: true }),
    groups: f.json({ ...label('accountGroups') }),
    journalPrefix: f.string({ ...label('journalPrefix'), maxLength: 16 }),
  },
})

const periods = defineCollection({
  ...label('periods'),
  classification: 'tax',
  writes: 'actions',
  guarantees: { revision: true },
  access: 'actions-only',
  unique: [['book', 'month']],
  lifecycle: {
    field: 'state',
    initial: 'open',
    final: ['closed'],
    transitions: {
      configure: { from: ['open'], to: 'open', by: ['members'], sets: ['accountChart'] },
      approve: { from: ['open'], to: 'open', by: ['members'] },
      book: { from: ['open'], to: 'open', by: ['members'] },
      close: { from: ['open'], to: 'closed', by: ['members'] },
    },
  },
  fields: {
    book: f.ref('books', { ...label('book'), onDelete: 'restrict', required: true }),
    accountChart: f.ref('accountCharts', { ...label('companyChart'), onDelete: 'restrict' }),
    month: f.string({ ...label('month'), maxLength: 7, required: true }),
    state: f.enum(['open', 'closed'] as const, { ...label('state'), required: true }),
  },
})

const bills = defineCollection({
  ...label('bills'),
  classification: 'tax',
  writes: 'actions',
  guarantees: { revision: true },
  access: { read: ['app'], write: ['app'], inherit: ['book'] },
  unique: [['book', 'identity']],
  lifecycle: {
    field: 'state',
    initial: 'draft',
    transitions: { lock: { from: ['draft'], to: 'locked' } },
    final: ['locked'],
  },
  fields: {
    book: f.ref('books', { ...label('book'), onDelete: 'restrict', required: true }),
    period: f.ref('periods', { ...label('period'), onDelete: 'restrict', required: true }),
    day: f.date({ ...label('day'), required: true }),
    reference: f.string({ ...label('reference'), maxLength: 80, required: true }),
    supplier: f.string({ ...label('supplier'), maxLength: 160, required: true }),
    partner: f.string({ ...label('partner'), maxLength: 300 }),
    identity: f.string({ ...label('identity'), maxLength: 280, required: true }),
    net: f.money({ ...label('net'), currency: 'PLN', required: true }),
    vat: f.money({ ...label('vat'), currency: 'PLN', required: true }),
    original: f.ref('bills', { ...label('original'), onDelete: 'restrict' }),
    attachment: f.file({ ...label('attachment'), sessionOnly: true }),
    state: f.enum(['draft', 'locked'] as const, { ...label('state'), required: true }),
  },
})

// This records the decision under the same period lock as closing, without creating financial lines.
const approvals = defineCollection({
  ...label('approvals'),
  classification: 'tax',
  kind: 'journal',
  access: 'actions-only',
  writes: 'actions',
  guarantees: { revision: true },
  fields: {
    source: f.ref('bills', { ...label('source'), required: true, onDelete: 'restrict' }),
    period: f.ref('periods', { ...label('period'), required: true, onDelete: 'restrict' }),
  },
})

const invoices = defineCollection({
  ...label('invoices'),
  classification: 'tax',
  writes: 'actions',
  access: 'actions-only',
  guarantees: { revision: true },
  unique: [['book', 'identity']],
  fields: {
    book: f.ref('books', { ...label('book'), onDelete: 'restrict', required: true }),
    period: f.ref('periods', { ...label('period'), onDelete: 'restrict', required: true }),
    day: f.date({ ...label('day'), required: true }),
    reference: f.string({ ...label('reference'), maxLength: 80, required: true }),
    buyer: f.string({ ...label('buyer'), maxLength: 160, required: true }),
    partner: f.string({ ...label('partner'), maxLength: 300 }),
    identity: f.string({ ...label('identity'), maxLength: 280, required: true }),
    net: f.money({ ...label('net'), currency: 'PLN', required: true }),
    vat: f.money({ ...label('vat'), currency: 'PLN', required: true }),
  },
})

const invoiceApprovals = defineCollection({
  ...label('invoiceApprovals'),
  classification: 'tax',
  kind: 'journal',
  access: 'actions-only',
  writes: 'actions',
  guarantees: { revision: true },
  fields: {
    invoice: f.ref('invoices', { ...label('invoice'), required: true, onDelete: 'restrict' }),
    period: f.ref('periods', { ...label('period'), required: true, onDelete: 'restrict' }),
  },
})

const bankScope = {
  book: f.ref('books', { ...label('book'), required: true, onDelete: 'restrict' }),
  period: f.ref('periods', { ...label('period'), required: true, onDelete: 'restrict' }),
  bankAccount: f.string({ ...label('bankAccount'), required: true, maxLength: 100 }),
}

// A journal cannot enforce uniqueness across two different month locks. This reservation
// contains no posting or allocation. Only the versioned journal proves a completed request.
const bankKeys = defineCollection({
  ...label('bankKeys'), classification: 'tax', access: 'actions-only', writes: 'actions',
  guarantees: { revision: true },
  unique: [['book', 'bankAccount', 'movementId']],
  fields: {
    ...bankScope,
    movementId: f.string({ ...label('movementId'), required: true, maxLength: 160 }),
  },
})

const bankDecisions = defineCollection({
  ...label('bankDecisions'), classification: 'tax', access: 'actions-only', writes: 'actions',
  guarantees: { revision: true }, kind: 'journal', amounts: ['amount'],
  fields: {
    ...bankScope,
    lineId: f.string({ ...label('bankLine'), required: true, maxLength: 160 }),
    movementId: f.string({ ...label('movementId'), required: true, maxLength: 160 }),
    sequence: f.number({ ...label('sequence'), required: true, min: 1, integer: true }),
    decisionId: f.string({ ...label('decisionId'), required: true, maxLength: 109 }),
    allocationId: f.string({ ...label('allocationId'), required: true, maxLength: 109 }),
    matchId: f.string({ ...label('decisionId'), maxLength: 109 }),
    invoice: f.ref('invoices', { ...label('invoice'), required: true, onDelete: 'restrict' }),
    kind: f.enum(['allocation', 'link', 'reversal'] as const, { ...label('kind'), required: true }),
    operation: f.string({ ...label('operation'), required: true, maxLength: 120 }),
    amount: f.money({ ...label('amount'), required: true, currency: 'PLN' }),
    statement: f.json({ ...label('bankLine'), required: true }),
    reason: f.string({ ...label('reason'), maxLength: 240 }),
  },
})

const paymentReferences = defineCollection({
  ...label('paymentReferences'), classification: 'tax', access: 'actions-only', writes: 'actions',
  guarantees: { revision: true }, kind: 'journal',
  fields: {
    ...bankScope,
    operation: f.string({ ...label('operation'), required: true, maxLength: 120 }),
    invoice: f.ref('invoices', { ...label('invoice'), required: true, onDelete: 'restrict' }),
    movementId: f.string({ ...label('movementId'), required: true, maxLength: 160 }),
    reference: f.string({ ...label('paymentRef'), required: true, maxLength: 80 }),
    day: f.date({ ...label('day'), required: true }),
    amount: f.money({ ...label('amount'), required: true, currency: 'PLN' }),
  },
})

const journalNumbers = defineCollection({
  ...label('journalNumbers'), classification: 'tax', access: 'actions-only', writes: 'actions',
  kind: 'journal', guarantees: { revision: true },
  fields: {
    book: f.ref('books', { ...label('book'), required: true, onDelete: 'restrict' }),
    period: f.ref('periods', { ...label('period'), required: true, onDelete: 'restrict' }),
    operation: f.string({ ...label('operation'), required: true, maxLength: 120 }),
    reversal: f.boolean({ ...label('reversal'), required: true }),
    prefix: f.string({ ...label('journalPrefix'), maxLength: 16, required: true }),
    serial: f.sequence({ ...label('journalNumber'), per: 'period', pad: 4 }),
  },
})

const ledger = defineCollection({
  ...label('ledger'),
  classification: 'tax',
  writes: 'actions',
  guarantees: { revision: true },
  access: 'actions-only',
  kind: 'journal',
  amounts: ['amount'],
  fields: {
    book: f.ref('books', { ...label('book'), onDelete: 'restrict', required: true }),
    period: f.ref('periods', { ...label('period'), onDelete: 'restrict', required: true }),
    day: f.date({ ...label('day'), required: true }),
    reference: f.string({ ...label('reference'), maxLength: 80, required: true }),
    operation: f.string({ ...label('operation'), maxLength: 120, required: true }),
    bankAccount: f.string({ ...label('bankAccount'), maxLength: 100 }),
    movementId: f.string({ ...label('movementId'), maxLength: 160 }),
    allocationId: f.string({ ...label('allocationId'), maxLength: 109 }),
    separate: f.boolean({ ...label('separateReceipt') }),
    appliesTo: f.ref('bills', { ...label('original'), onDelete: 'restrict' }),
    source: f.ref('bills', { ...label('source'), onDelete: 'restrict' }),
    invoice: f.ref('invoices', { ...label('invoice'), onDelete: 'restrict' }),
    kind: f.enum(['opening', 'general', 'bill', 'credit', 'sale', 'allocation', 'bankMovement'] as const, {
      ...label('kind'), required: true,
    }),
    account: f.string({ ...label('account'), maxLength: 88, required: true }),
    bookedName: f.text({ ...label('bookedName') }),
    bookedNamePl: f.text({ ...label('accountNamePl') }),
    bookedPath: f.text({ ...label('accountGroups') }),
    debit: f.boolean({ ...label('debit'), required: true }),
    amount: f.money({ ...label('amount'), currency: 'PLN', required: true }),
    reversal: f.boolean({ ...label('reversal'), required: true }),
    reason: f.string({ ...label('reason'), maxLength: 240 }),
  },
})

export type Book = RecordOf<typeof books>
export type Bill = RecordOf<typeof bills>
export type AccountChart = RecordOf<typeof accountCharts>
export type Period = RecordOf<typeof periods>
export type CustomerInvoice = RecordOf<typeof invoices>
export type BankDecision = RecordOf<typeof bankDecisions>
export type JournalNumber = RecordOf<typeof journalNumbers>
export type Line = RecordOf<typeof ledger>

export default defineApp({
  name: 'Accounting',
  language: 'en',
  category: 'finance',
  icon: 'calculator',
  color: 'teal',
  description: source('summary'),
  contracts: { asks: ['legal-entity@1', 'organization@1'] },
  collections: { books, accountCharts, periods, bills, approvals, invoices, invoiceApprovals, bankKeys, bankDecisions, paymentReferences, journalNumbers, ledger },
})
