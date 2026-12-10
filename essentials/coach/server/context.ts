import type {
  CoachContextItem,
  CoachContextSnapshot,
  ContextItemKind,
  ContextItemStatus,
} from '../coach.collections'
import type { CoachGap, CoachWarning, TargetOption } from '../shared/coach'
import { containsMoney, detectBriefConflicts } from './gate'
import { contracts, type CoachBriefRecord, type CoachCtx, type ContractItem } from './types'

const MAX_ITEM_CONTENT = 4_000
const PRICING_HINT = /\b(?:pric(?:e|es|ing)|cost|fee|plan|tier|tarif|preis(?:e)?|kosten|gebühr|cena|ceny|cennik|pris(?:er)?|abonnement|subscription)\b/i

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

export function dealTargetFromItem(item: ContractItem): TargetOption {
  const title = str(item.title) || item.ref
  const parts: string[] = []
  const stage = str(item.stageType)
  if (stage) parts.push(stage)
  const amount = num(item.amount)
  const currency = str(item.currency)
  if (amount !== null) parts.push(currency ? `${amount} ${currency}` : String(amount))
  const closeDate = str(item.closeDate)
  if (closeDate) parts.push(closeDate)
  return {
    ref: item.ref,
    title: title.slice(0, 200),
    subtitle: parts.length ? parts.join(' · ').slice(0, 200) : null,
  }
}

export function accountTargetFromItem(item: ContractItem): TargetOption {
  const title = str(item.name) || str(item.domain) || item.ref
  const parts = [str(item.industry), str(item.domain)].filter(Boolean)
  return {
    ref: item.ref,
    title: title.slice(0, 200),
    subtitle: parts.length ? parts.join(' · ').slice(0, 200) : null,
  }
}

export type BuiltContext = {
  snapshot: CoachContextSnapshot
  dealTarget: TargetOption | null
  accountTarget: TargetOption | null
}

export async function buildContextSnapshot(
  ctx: CoachCtx,
  params: {
    meeting: {
      ref: string
      title: string
      start?: string | null
      end?: string | null
      guests?: readonly string[]
    }
    goal: string
    dealRef: string | null
    accountRef: string | null
    brief: CoachBriefRecord | null
    roleplay: boolean
    personId: string
  },
): Promise<BuiltContext> {
  const items: CoachContextItem[] = []
  const addItem = (
    kind: ContextItemKind,
    title: string,
    content: string,
    source: string,
    status: ContextItemStatus,
  ) => {
    const trimmed = content.trim()
    if (!trimmed) return
    items.push({
      id: `K${items.length + 1}`,
      kind,
      title: title.trim().slice(0, 160),
      content: trimmed.slice(0, MAX_ITEM_CONTENT),
      source,
      status,
    })
  }

  let hadFormatError = false
  const fmts = contracts(ctx.formats)

  // 1. Meeting title, scheduled time and guests from meeting@1
  const guests = [...new Set((params.meeting.guests ?? []).map((g) => g.trim()).filter(Boolean))]
  const meetingLines = [
    params.meeting.title ? `Title: ${params.meeting.title}` : '',
    params.meeting.start ? `Start: ${params.meeting.start}` : '',
    params.meeting.end ? `End: ${params.meeting.end}` : '',
    guests.length ? `Guests: ${guests.join(', ')}` : '',
  ].filter(Boolean)
  addItem('meeting', params.meeting.title || 'Meeting', meetingLines.join('\n'), 'meeting@1', 'record')

  // 2. Call goal
  if (params.goal.trim()) {
    addItem('goal', 'Call goal', params.goal, 'coach:goal', 'record')
  }

  // 3. Private coaching notes
  const [notesRow] = await ctx.db.collection('coachNotes').list({ where: { person: params.personId }, limit: 1 }).catch(() => [])
  if (notesRow?.text?.trim()) {
    addItem('notes', 'Private coach notes', notesRow.text, 'coach:notes', 'record')
  }

  // 4. Linked deal@1
  let dealTarget: TargetOption | null = null
  let accountRef = params.accountRef
  let marketRef: string | null = null

  if (params.dealRef) {
    try {
      const deal = await fmts.get(params.dealRef)
      if (deal) {
        dealTarget = dealTargetFromItem(deal)
        if (!accountRef && str(deal.account)) accountRef = str(deal.account)
        if (str(deal.market)) marketRef = str(deal.market)
        const lines = [
          `Title: ${dealTarget.title}`,
          str(deal.stageType) ? `Stage: ${str(deal.stageType)}` : '',
          num(deal.amount) !== null ? `Amount: ${num(deal.amount)}${str(deal.currency) ? ` ${str(deal.currency)}` : ''}` : '',
          str(deal.closeDate) ? `Close date: ${str(deal.closeDate)}` : '',
        ].filter(Boolean)
        addItem('deal', `Deal: ${dealTarget.title}`, lines.join('\n'), 'deal@1', 'record')
      }
    } catch {
      hadFormatError = true
    }
  }

  // 5. Linked account@1
  let accountTarget: TargetOption | null = null
  if (accountRef) {
    try {
      const account = await fmts.get(accountRef)
      if (account) {
        accountTarget = accountTargetFromItem(account)
        if (!marketRef && str(account.market)) marketRef = str(account.market)
        const lines = [
          `Account: ${accountTarget.title}`,
          str(account.domain) ? `Domain: ${str(account.domain)}` : '',
          str(account.industry) ? `Industry: ${str(account.industry)}` : '',
          str(account.employeeRange) ? `Size: ${str(account.employeeRange)}` : '',
          str(account.country) ? `Country: ${str(account.country)}` : '',
          str(account.summary) ? `Summary: ${str(account.summary)}` : '',
        ].filter(Boolean)
        addItem('account', `Account: ${accountTarget.title}`, lines.join('\n'), 'account@1', 'record')
      }
    } catch {
      hadFormatError = true
    }
  }

  // 6. market@1 briefing (confirmed facts -> approved; profile/lessons -> research)
  let approvedFactsText = ''
  if (!marketRef) {
    try {
      const listed = await fmts.list('market@1', { limit: 1 })
      if (listed.items[0]?.ref) marketRef = listed.items[0].ref
    } catch {
      hadFormatError = true
    }
  }
  if (marketRef) {
    try {
      const answer = await fmts.call('market@1', 'getBriefing', { market: marketRef, ensureProfile: false })
      if (answer.status === 'ok') {
        const b = answer.result
        const factsBlock = str(b.factsBlock)
        const factsArr = Array.isArray(b.facts)
          ? (b.facts as unknown[])
              .filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
              .map((x) => [str(x.question), str(x.answer)].filter(Boolean).join(': '))
              .filter(Boolean)
              .join('\n')
          : ''
        approvedFactsText = factsBlock || factsArr
        if (approvedFactsText) {
          addItem('market_facts', `Confirmed market facts${str(b.name) ? ` (${str(b.name)})` : ''}`, approvedFactsText, 'market@1', 'approved')
        }

        const researchParts = [
          str(b.productName) ? `Product: ${str(b.productName)}` : '',
          str(b.icpSummary) ? `ICP: ${str(b.icpSummary)}` : '',
          str(b.uspBlock) ? `USP:\n${str(b.uspBlock)}` : '',
          str(b.productProfile) ? `Profile:\n${str(b.productProfile)}` : '',
        ].filter(Boolean)
        if (researchParts.length) {
          addItem('market_profile', 'Market profile (unconfirmed research)', researchParts.join('\n\n'), 'market@1', 'research')
        }

        const lessonsBlock = str(b.lessonsBlock)
        const lessonsArr = Array.isArray(b.lessons)
          ? (b.lessons as unknown[])
              .filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
              .map((x) => str(x.text))
              .filter(Boolean)
              .join('\n')
          : ''
        const lessons = lessonsBlock || lessonsArr
        if (lessons) {
          addItem('market_lessons', 'Market lessons (research)', lessons, 'market@1', 'research')
        }
      }
    } catch {
      hadFormatError = true
    }
  }

  // 7. knowledge@1 search hits (up to 5)
  const knowledgeQuery = [accountTarget?.title, dealTarget?.title, params.goal].filter(Boolean).join(' ').trim().slice(0, 200)
  if (knowledgeQuery) {
    try {
      const hits = await fmts.search('knowledge@1', knowledgeQuery, { limit: 5 })
      for (const hit of hits.items.slice(0, 5)) {
        const title = str(hit.title) || 'Knowledge page'
        const body = str(hit.summary) || str(hit.body)
        if (body) addItem('knowledge', title, body, 'knowledge@1', 'record')
      }
    } catch {
      hadFormatError = true
    }
  }

  // 8. Team brief (facts, method, mustAsk -> status 'brief')
  let briefFactsText = ''
  let briefMethod = ''
  let mustAsk: string[] = []
  if (params.brief) {
    briefFactsText = (params.brief.facts ?? '').trim()
    briefMethod = (params.brief.method ?? '').trim()
    mustAsk = Array.isArray(params.brief.mustAsk)
      ? params.brief.mustAsk.filter((q): q is string => typeof q === 'string' && q.trim().length > 0).map((q) => q.trim())
      : []

    if (briefFactsText) {
      addItem('brief_facts', `Brief facts: ${params.brief.title}`, briefFactsText, `coachBriefs:${params.brief.id}`, 'brief')
    }
    if (briefMethod) {
      addItem('brief_method', `Brief method: ${params.brief.title}`, briefMethod, `coachBriefs:${params.brief.id}`, 'brief')
    }
    if (mustAsk.length) {
      addItem('brief_must_ask', `Must-ask questions: ${params.brief.title}`, mustAsk.map((q, i) => `${i + 1}. ${q}`).join('\n'), `coachBriefs:${params.brief.id}`, 'brief')
    }
  }

  // Gaps
  const gaps: CoachGap[] = []
  if (!dealTarget) gaps.push('no_deal')
  if (!params.brief) gaps.push('no_brief')
  if (params.roleplay) gaps.push('no_customer')
  const factCorpus = [approvedFactsText, briefFactsText].filter(Boolean).join('\n')
  if (!factCorpus) {
    gaps.push('no_facts')
    gaps.push('no_pricing')
  } else if (!containsMoney(factCorpus) && !PRICING_HINT.test(factCorpus)) {
    gaps.push('no_pricing')
  }
  if (hadFormatError) gaps.push('facts_unavailable')

  // Conflict warnings (brief wins over approved market facts; never blocks)
  const warnings: CoachWarning[] = detectBriefConflicts(briefFactsText, approvedFactsText)

  return {
    snapshot: { items, briefMethod, mustAsk, gaps, warnings },
    dealTarget,
    accountTarget,
  }
}
