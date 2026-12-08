import { defineAction, defineTrigger } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { addDays, fillPlaceholders, parseMail, parseTexts, textFor, type Mail, type Texts } from '../engine'
import { localDay } from '../shared/day'
import { EXTRA_ROLES, LOCALES, WELCOME_CONTACTS, WELCOME_SECTIONS, type WelcomeSection } from '../shared/onboarding'
import { strings, type Key } from '../shared/strings'
import { employmentOf, formats, isGuest, quietly } from './hr'
import { conflict, invalid, isHr, requireHr, type Ctx } from './model'
import { dayIn, personAddress } from './notices'
import { again, hrPeople, requireStep, requireWork, type RunRec, type StepRec } from './runs'
import { companyDay, runDay, zoneOfRun, zonesOf } from './zones'

type Lang = (typeof LOCALES)[number]
export type WelcomeMail = Mail & { sections?: WelcomeSection[] }

const isLang = (v: unknown): v is Lang => typeof v === 'string' && (LOCALES as readonly string[]).includes(v)

/**
 * A welcome step's mail with its sections (§12.2). The account section is always first and cannot be left out; a
 * welcome is sent by a person (HR) at once or on a day they pick, so its mode is always manual.
 */
export function parseWelcome(v: unknown): { value: WelcomeMail | null; issues: string[] } {
  const mail = parseMail(v, 'mail', EXTRA_ROLES)
  const issues = [...mail.issues]
  const raw = (v && typeof v === 'object' ? (v as { sections?: unknown }).sections : undefined) ?? []
  const sections: WelcomeSection[] = [{ kind: 'account' }]
  if (!Array.isArray(raw) || raw.length > 12) issues.push('mail.sections: a list of at most 12 sections')
  else
    raw.forEach((s: unknown, i) => {
      const p = `mail.sections[${i}]`
      const o = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>
      if (!(WELCOME_SECTIONS as readonly unknown[]).includes(o.kind)) return issues.push(`${p}.kind: one of ${WELCOME_SECTIONS.join(', ')}`)
      if (o.kind === 'account') return
      if (o.kind !== 'custom') {
        if (sections.some((x) => x.kind === o.kind)) return issues.push(`${p}: ${String(o.kind)} only once`)
        return sections.push({ kind: o.kind as WelcomeSection['kind'] })
      }
      const heading = parseTexts(o.heading, `${p}.heading`, 200)
      const body = parseTexts(o.body, `${p}.body`, 4000)
      issues.push(...heading.issues, ...body.issues)
      if (o.contact !== undefined && o.contact !== null && !(WELCOME_CONTACTS as readonly unknown[]).includes(o.contact)) issues.push(`${p}.contact: one of ${WELCOME_CONTACTS.join(', ')}`)
      sections.push({ kind: 'custom', heading: heading.value, body: body.value, contact: (o.contact as WelcomeSection['contact']) ?? null })
    })
  if (!mail.value) return { value: null, issues: issues.length ? issues : ['mail: a welcome needs its subject, body and recipients'] }
  return { value: issues.length ? null : { ...mail.value, mode: 'manual', sections }, issues }
}

/** What the sections show, read once per mail: the workplace, the manager, team and peers, the buddy, the contacts. */
type Facts = {
  location: { name: string; address: string } | null
  team: string | null
  peers: string[]
  names: Record<string, string | null>
}

const nameOfPerson = async (ctx: Ctx, id: string | null | undefined) => (id ? ((await quietly(() => ctx.people.get(id), null))?.name ?? null) : null)
const str = (v: unknown) => (typeof v === 'string' && v ? v : null)

async function factsOf(ctx: Ctx, run: RunRec | null, sections: WelcomeSection[]): Promise<Facts> {
  const kinds = new Set(sections.map((s) => s.kind))
  const e = run ? await employmentOf(ctx, run.employment) : null
  let location: Facts['location'] = null
  if (kinds.has('location') && e?.location) {
    const l = await quietly(() => formats(ctx).get(e.location as string), null)
    if (l) location = { name: str(l.name) ?? '', address: [str(l.street), [str(l.postalCode), str(l.city)].filter(Boolean).join(' '), str(l.country)].filter(Boolean).join(', ') }
  }
  let team: string | null = null
  const peers: string[] = []
  if (kinds.has('team') && e?.team) {
    team = str((await quietly(() => formats(ctx).get(e.team as string), null))?.name)
    const same = await quietly(() => formats(ctx).list('employment@1', { where: { team: e.team as string }, limit: 20 }), { items: [], next: null })
    for (const other of same.items.filter((x) => x.ref !== e.ref && !x.exitDate).slice(0, 10)) {
      const who = typeof other.employee === 'string' ? await quietly(() => formats(ctx).get(other.employee as string), null) : null
      const name = who ? (str(who.displayName) ?? `${str(who.firstName) ?? ''} ${str(who.lastName) ?? ''}`.trim()) : ''
      if (name) peers.push(name)
    }
  }
  const values = (run?.values ?? {}) as Record<string, unknown>
  return { location, team, peers, names: { manager: str(values.manager), buddy: await nameOfPerson(ctx, run?.buddy), mentor: await nameOfPerson(ctx, run?.mentor) } }
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const para = (s: string) => `<p>${escape(s).replace(/\n/g, '<br>')}</p>`

/**
 * The welcome in one language: the subject and text filled from the run's values, then each section with what HR
 * Core and the run give. A section without content (no location, no buddy) is left out. Answers text and HTML.
 */
export function renderWelcome(mail: WelcomeMail, values: Record<string, unknown>, facts: Facts, lang: string, account: { email: string | null; guest: boolean; has: boolean }) {
  const t = strings.for(lang as Lang)
  const v = Object.fromEntries(Object.entries(values).map(([k, x]) => [k, typeof x === 'string' ? (/^\d{4}-\d{2}-\d{2}$/.test(x) ? dayIn(x, lang) : x) : null]))
  const subject = fillPlaceholders(textFor(mail.subject, lang), v).slice(0, 300)
  const parts: { heading: string; lines: string[]; link?: { href: string; label: string } }[] = []
  for (const s of mail.sections ?? [{ kind: 'account' }]) {
    if (s.kind === 'account' && !account.has) parts.push({ heading: t('welcomeAccountHeading'), lines: [account.guest ? t('welcomeAccountGuest') : account.email ? t('welcomeAccountBody', { email: account.email }) : t('welcomeAccountLater')] })
    if (s.kind === 'location' && facts.location)
      parts.push({ heading: t('welcomeLocationHeading'), lines: [facts.location.name, facts.location.address].filter(Boolean), ...(facts.location.address ? { link: { href: `https://www.openstreetmap.org/search?query=${encodeURIComponent(facts.location.address)}`, label: t('welcomeLocationMap') } } : {}) })
    if (s.kind === 'team' && (facts.names.manager || facts.team || facts.peers.length))
      parts.push({ heading: t('welcomeTeamHeading'), lines: [facts.names.manager ? t('welcomeTeamManager', { name: facts.names.manager }) : '', facts.team ? t('welcomeTeamName', { team: facts.team }) : '', facts.peers.length ? t('welcomeTeamPeers', { names: facts.peers.join(', ') }) : ''].filter(Boolean) })
    if (s.kind === 'buddy' && facts.names.buddy) parts.push({ heading: t('welcomeBuddyHeading'), lines: [t('welcomeBuddyBody', { name: facts.names.buddy })] })
    if (s.kind === 'custom') {
      const contact = s.contact ? facts.names[s.contact] : null
      parts.push({ heading: fillPlaceholders(textFor(s.heading as Texts, lang), v), lines: [fillPlaceholders(textFor(s.body as Texts, lang), v), contact ? t('welcomeContact', { name: contact }) : ''].filter(Boolean) })
    }
  }
  const body = fillPlaceholders(textFor(mail.body, lang), v)
  const text = [body, ...parts.map((p) => [p.heading, ...p.lines, ...(p.link ? [`${p.link.label}: ${p.link.href}`] : [])].join('\n'))].join('\n\n')
  const html = `<!doctype html><html lang="${lang}"><body style="font-family:Helvetica,Arial,sans-serif;font-size:15px;color:#111;max-width:600px">${para(body)}${parts
    .map((p) => `<h2 style="font-size:17px;margin:24px 0 6px">${escape(p.heading)}</h2>${p.lines.map(para).join('')}${p.link ? `<p><a href="${escape(p.link.href)}">${escape(p.link.label)}</a></p>` : ''}`)
    .join('')}</body></html>`
  return { subject, text, html }
}

/** Example values for a preview in the step editor, in the reader's language. */
function sampleValues(lang: Lang, today: string): Record<string, string> {
  const t = strings.for(lang)
  const start = addDays(today, 14)
  return { firstName: t('sampleFirstName'), lastName: t('sampleLastName'), name: `${t('sampleFirstName')} ${t('sampleLastName')}`, startDate: start, jobTitle: t('sampleJobTitle'), location: t('sampleLocation'), workEmail: t('sampleEmail'), legalEntity: t('sampleLegalEntity'), manager: t('sampleManager') }
}

function welcomeOf(step: StepRec): WelcomeMail {
  if (step.kind !== 'welcome' || !step.mail) throw invalid('step: a welcome step')
  return step.mail as WelcomeMail
}

export const previewWelcome = defineAction(
  app,
  {
    title: 'Preview a welcome',
    description:
      'Shows a welcome mail as the new hire will get it (§12.2): of a run’s welcome step with what HR Core and the run give, or of a draft from the step editor with example values. In the language asked for. HR (onboarding), and the people responsible for the step for their run’s step.',
    effect: 'read',
    input: { step: f.string({ maxLength: 80 }), mail: f.json({ description: 'A draft: { subject, body, to, sections }.' }), language: f.enum(LOCALES, { required: true }) },
    output: { subject: f.string({ required: true }), text: f.text({ required: true, maxLength: 100_000 }), html: f.text({ required: true, maxLength: 100_000 }) },
  },
  async (input, ctx) => {
    const lang = input.language
    if (!input.step) {
      await requireHr(ctx)
      const draft = parseWelcome(input.mail)
      if (!draft.value) throw invalid('The welcome is incomplete', draft.issues)
      const t = strings.for(lang)
      const facts: Facts = { location: { name: t('sampleLocation'), address: t('sampleAddress') }, team: t('sampleTeam'), peers: [t('samplePeer')], names: { manager: t('sampleManager'), buddy: t('sampleBuddy'), mentor: t('sampleBuddy') } }
      return renderWelcome(draft.value, sampleValues(lang, await companyDay(ctx)), facts, lang, { email: t('sampleEmail'), guest: false, has: false })
    }
    const { step, run } = await requireStep(ctx, input.step)
    await requireWork(ctx, step)
    const mail = welcomeOf(step)
    const values = (step.values ?? run?.values ?? {}) as Record<string, unknown>
    const guest = Boolean(run?.guest) || (await isGuest(ctx, run?.person))
    return renderWelcome(mail, values, await factsOf(ctx, run, mail.sections ?? []), lang, { email: str(values.workEmail), guest, has: Boolean(run?.person) && !guest })
  },
)

/**
 * Sends a welcome (§12.2), as the HR person who sent or scheduled it: the account invitation through HR Core's
 * `employee@1` `invite` (the OS manages members only for a person, never the app), then the welcome mail to the new
 * hire. A guest gets no invite (Turn into employee gives the account); someone with an account neither. The step is
 * done once the mail went out; what the invite answered is kept with the step.
 */
async function deliver(ctx: Ctx, step: StepRec, language: Lang): Promise<{ mailed: number; invite: string; problem: string | null }> {
  const run = await ctx.db.collection('runs').get(step.run)
  if (!run || run.state !== 'open') return { mailed: 0, invite: 'none', problem: 'closed' }
  const mail = welcomeOf(step)
  const values = (step.values ?? run.values ?? {}) as Record<string, unknown>
  const guest = Boolean(run.guest) || (await isGuest(ctx, run.person))
  let invite = guest ? 'guest' : run.person ? 'none' : 'failed'
  if (!guest && !run.person) {
    const res = await quietly(() => formats(ctx).call('employee@1', 'invite', { employee: run.employee, language }, { idempotencyKey: `welcome:${step.id}` }), { status: 'none' as const })
    invite = res.status === 'ok' && typeof res.result.status === 'string' ? res.result.status : 'failed'
  }
  const { address, lang: own } = await personAddress(ctx, run, values)
  const lang = run.person ? own : language
  let mailed = 0
  let problem: string | null = null
  if (!address) problem = 'no-address'
  else {
    const m = renderWelcome(mail, values, await factsOf(ctx, run, mail.sections ?? []), lang, { email: str(values.workEmail), guest, has: Boolean(run.person) && !guest })
    try {
      await ctx.mail.send({ ...(mail.from ? { from: mail.from } : {}), to: [address], subject: m.subject, text: m.text, html: m.html, idempotencyKey: `welcome:${step.id}` })
      mailed = 1
    } catch (err) {
      problem = err instanceof Error && /no_sender|off/.test(String((err as { issues?: unknown }).issues ?? err.message)) ? 'no-sender' : 'failed'
    }
  }
  await again(async () => {
    const fresh = await ctx.db.collection('steps').get(step.id)
    if (!fresh || fresh.state !== 'open') return
    const answers = { ...((fresh.answers ?? {}) as Record<string, unknown>), invite, scheduledAt: null }
    const done = mailed ? { state: 'done' as const, doneBy: ctx.user.id, doneAt: new Date().toISOString(), sentAt: new Date().toISOString() } : {}
    await ctx.db.collection('steps').update(fresh.id, { answers, ...done }, { expectedVersion: fresh.version })
  })
  return { mailed, invite, problem }
}

export const sendWelcome = defineAction(
  app,
  {
    title: 'Send a welcome',
    description:
      'Sends a run’s welcome step now, or on the day and time given (`at`): the account invitation through HR Core in `language` (the language of the invite and, until the person has an account, of the mail), then the welcome mail with its sections. Sending later again moves the time; `at` empty sends now. HR (onboarding) only, as HR of the person in HR Core.',
    effect: 'write',
    input: { step: f.string({ required: true, maxLength: 80 }), language: f.enum(LOCALES, { required: true }), at: f.datetime({ description: 'When to send; empty: now.' }) },
    output: { scheduled: f.string(), mailed: f.number({ required: true }), invite: f.string({ required: true }), problem: f.string() },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const { step, run } = await requireStep(ctx, input.step)
    welcomeOf(step)
    if (step.state !== 'open') throw conflict('The welcome was already sent or skipped')
    if (!run || run.state !== 'open') throw conflict('The onboarding is closed')
    if (input.at && input.at > new Date().toISOString()) {
      const zone = zoneOfRun(await zonesOf(ctx), run)
      if (localDay(zone, new Date(input.at)) > addDays(localDay(zone), 390)) throw invalid('at: within 390 days')
      // As HR: the timer runs as the person who set it, so the invite is still HR's own call.
      await ctx.timers.set({ trigger: 'welcomeTimer', key: `welcome:${step.id}`, at: input.at, data: { step: step.id, language: input.language } })
      await ctx.db.collection('steps').update(step.id, { answers: { ...((step.answers ?? {}) as Record<string, unknown>), scheduledAt: input.at, language: input.language } }, { expectedVersion: step.version })
      return { scheduled: input.at, mailed: 0, invite: 'none', problem: null }
    }
    await ctx.timers.cancel({ trigger: 'welcomeTimer', key: `welcome:${step.id}` })
    return { scheduled: null, ...(await deliver(ctx, step, input.language)) }
  },
)

/** A welcome HR scheduled: sent on its day as that HR person. HR hears when it could not go out. */
export const welcomeTimer = defineTrigger(app, { on: { timer: true }, as: 'actor', description: 'Sends a welcome on the day HR picked, as that HR person' }, async (event, ctx) => {
  if (event.kind !== 'timer') return
  const { step: id, language } = (event.data ?? {}) as { step?: string; language?: string }
  const step = id ? await ctx.db.collection('steps').get(id) : null
  if (!step || step.state !== 'open' || !(await isHr(ctx))) return
  const out = await deliver(ctx, step, isLang(language) ? language : 'en')
  if (!out.problem || out.problem === 'closed') return
  const run = await ctx.db.collection('runs').get(step.run)
  const one = (l: Lang) => ({ title: strings.for(l)('welcomeFailedTitle', { name: run?.name ?? '' }).slice(0, 200), body: strings.for(l)(`mailFailed_${out.problem!.replace('-', '_')}` as Key).slice(0, 4000) })
  await ctx.notify({ to: await hrPeople(ctx, run?.legalEntity), ...one('en'), translations: Object.fromEntries(LOCALES.filter((l) => l !== 'en').map((l) => [l, one(l)])), key: `welcome-failed:${step.id}:${await runDay(ctx, run ?? {})}`, path: `/steps/${step.id}`, record: { collection: 'steps', id: step.id } })
})

/** Not sent any more: a skipped step or a run that ended. */
export async function cancelWelcome(ctx: Ctx, step: { id: string; kind: string }): Promise<void> {
  if (step.kind === 'welcome') await ctx.timers.cancel({ trigger: 'welcomeTimer', key: `welcome:${step.id}` })
}

