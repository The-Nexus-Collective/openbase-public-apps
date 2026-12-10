import { fakeHolder, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import { admin, adminAgent, approve, employee, failure, postsOf, runsOf, script, settle, sources, topic, yt } from './helpers'

type IdeaRow = {
  id: string
  title: string
  state: string
  revision: number
  approvedRevision?: number | null
  overlap?: number | null
  caption?: string | null
  hashtags?: string | null
  sources?: string[] | null
  handedRef?: string | null
  handedRevision?: number | null
  version: number
}

const OWN = { title: 'Your week, planned in one evening', kind: 'reel', hook: 'What if Sunday did the cooking for you?', beats: ['Show the empty fridge', 'Plan three dinners', 'Show the full week'], onScreen: ['Sunday, 6 pm'], caption: 'One evening of planning, five relaxed dinners.', hashtags: ['mealplanning', '#weeknight dinners'], cta: 'Save this for Sunday', rationale: 'Takes the number-led hook and the before and after of source 1.', sources: [1] }
const COPIED = { title: 'How we plan meals i1', kind: 'short', hook: '', beats: [], onScreen: [], caption: 'meal prep for the week', hashtags: [], cta: '', rationale: 'Too close to source 1.', sources: [1] }

const ANALYSIS = { subject: 'meal prep', format: 'list', hookType: 'number', hook: '3 dinners in 10 minutes', structure: ['hook', 'three dishes', 'call to action'], cta: 'Follow for more', whyItWorks: 'A concrete promise' }

/** A YouTube run that analyses two posts and writes the scripted ideas. */
async function ideasRun(input: { ideas: unknown[]; match?: string; topic?: Record<string, unknown> }) {
  await sources({ apify: false })
  const t = await topic({ keywords: 'meal prep', ideasPerRun: 2, purpose: 'Sell weekly meal plans', tone: 'warm', ...input.topic })
  await script([
    yt.search(['i1', 'i2']),
    yt.videos([
      { id: 'i1', channel: 'UCi', views: 90_000 },
      { id: 'i2', channel: 'UCj', views: 5_000 },
    ]),
    ...yt.baseline('UCi', 5_000, [3_000, 4_000]),
    ...yt.baseline('UCj', 100, [2_000]),
  ])
  await admin().ai.script(
    [
      { match: 'You study how a short social video is built', json: ANALYSIS },
      { match: input.match ?? 'You write ideas for short social videos', json: { ideas: input.ideas } },
    ],
    { reset: true },
  )
  const { run } = (await admin().action('runNow', { topic: t.id })) as { run: string }
  await settle()
  const ideas = (await admin().collection('ideas').list({ where: { run }, orderBy: { field: 'slot', direction: 'asc' }, limit: 10 })) as unknown as IdeaRow[]
  return { topic: t, run, ideas }
}

describe('analysis and ideas', () => {
  it('[S13] writes ideas from how the strongest posts are built, marks what words cannot show as unknown, stores the overlap and tells reviewers once', async () => {
    const { topic: t, run, ideas } = await ideasRun({ ideas: [OWN, COPIED] })
    const [done] = await runsOf(t.id)
    expect(done).toMatchObject({ id: run, state: 'done' })
    expect(ideas).toHaveLength(2)
    const posts = await postsOf(t.id)
    const top = posts.find((p) => p.externalId === 'i1')!
    expect(top.analysis).toMatchObject({ hook: '3 dinners in 10 minutes', spokenHook: 'unknown', onScreenText: 'unknown', cuts: 'unknown', readFrom: 'caption' })
    const [own, copied] = ideas
    expect(own).toMatchObject({ state: 'new', revision: 1, hashtags: '#mealplanning #weeknightdinners', sources: [top.id] })
    expect(own!.overlap ?? 0).toBeLessThan(0.2)
    expect(copied!.overlap).toBe(1)
    const detail = (await employee().action('ideaDetail', { idea: own!.id })) as { idea: { id: string }; sources: Array<{ id: string; platform: string }> }
    expect(detail.idea.id).toBe(own!.id)
    expect(detail.sources).toEqual([expect.objectContaining({ id: top.id, platform: 'youtube' })])

    await admin().triggers.fire('heartbeat')
    await settle()
    const told = (await admin().notifications.list({ limit: 100 })).items.filter((i) => i.path === '/ideas' && i.title.includes(t.name))
    expect(told).toHaveLength(1)
    expect(told[0]!.title).toBe(`2 new ideas for ${t.name}`)
  })

  it('[S14] takes product claims from the Playbooks briefing of the topic\'s market', async () => {
    const market = '6a7d0000-0000-4000-8000-00000000a001'
    const markets = await fakeHolder(
      'market@1',
      {
        records: [{ id: market, code: 'US', name: 'United States', language: 'en', contactBasis: 'opt_out' }],
        answers: {
          getBriefing: {
            result: { id: market, code: 'US', name: 'United States', language: 'en', productName: 'Acme Planner', productProfileStatus: 'ready', productProfile: 'Plans a week of dinners from what is in the fridge.', facts: [], lessons: [] },
          },
        },
      },
      admin(),
    )
    const { ideas } = await ideasRun({ ideas: [OWN], match: 'Product: Acme Planner', topic: { market: markets.refs[0]!, ideasPerRun: 1 } })
    expect(ideas).toHaveLength(1)
    expect((await markets.calls()).some((c) => c.action === 'getBriefing')).toBe(true)
  })
})

describe('review and handover', () => {
  let pool: IdeaRow[] = []
  let poolRun = ''
  const take = (n: number) => pool.splice(0, n)
  beforeAll(async () => {
    const made = await ideasRun({ ideas: Array.from({ length: 8 }, (_, i) => ({ ...OWN, title: `${OWN.title} ${i + 1}` })), topic: { ideasPerRun: 8 } })
    expect(made.ideas).toHaveLength(8)
    pool = made.ideas
    poolRun = made.run
  })

  it('[S15] keeps an approved idea approved and offers caption and script for copying when no app keeps social posts', async () => {
    const [idea] = take(1) as [IdeaRow]
    await approve(admin(), idea.id)
    const res = (await admin().action('handOverIdea', { idea: idea.id })) as { status: string; copy: { caption: string; script: string } }
    expect(res.status).toBe('none')
    expect(res.copy.caption).toBe('One evening of planning, five relaxed dinners.\n\n#mealplanning #weeknightdinners')
    expect(res.copy.script).toContain('Plan three dinners')
    const after = (await admin().collection('ideas').get(idea.id)) as unknown as IdeaRow
    expect(after.state).toBe('approved')
    expect(after.handedRef ?? null).toBeNull()
  })

  it('[S16] hands an approved revision to OpenPost once, however often it is handed over', async () => {
    const draft = '6a7d0000-0000-4000-8000-00000000b001'
    const holder = await fakeHolder('social-post@1', { records: [{ id: draft, text: 'draft', author: TEST_PEOPLE.admin.id }], answers: { draft: { result: { id: draft } } } }, admin())
    const [idea] = take(1) as [IdeaRow]
    expect(await failure(admin().action('handOverIdea', { idea: idea.id }))).toMatchObject({ status: 400 })
    await approve(admin(), idea.id)
    const first = (await admin().action('handOverIdea', { idea: idea.id })) as { status: string; ref: string }
    const again = (await admin().action('handOverIdea', { idea: idea.id })) as { status: string; ref: string }
    expect(first.status).toBe('ok')
    expect(again.ref).toBe(first.ref)
    const calls = (await holder.calls()).filter((c) => c.action === 'draft' && String(c.input.sourceKey).startsWith(`trends:${idea.id}:`))
    expect(calls).toHaveLength(1)
    expect(calls[0]!.input).toEqual({ text: 'One evening of planning, five relaxed dinners.\n\n#mealplanning #weeknightdinners', sourceKey: `trends:${idea.id}:1` })
    const after = (await admin().collection('ideas').get(idea.id)) as unknown as IdeaRow
    expect(after).toMatchObject({ handedRef: first.ref, handedRevision: 1 })
  })

  it('[S17] sends an approved idea back to new when it is edited, and hands over only the approved revision', async () => {
    const holder = await fakeHolder('social-post@1', { records: [{ id: '6a7d0000-0000-4000-8000-00000000b002', text: 'draft', author: TEST_PEOPLE.admin.id }], answers: { draft: { result: { id: '6a7d0000-0000-4000-8000-00000000b002' } } } }, admin())
    const [idea] = take(1) as [IdeaRow]
    await approve(admin(), idea.id)
    const edited = (await admin().action('editIdea', { idea: idea.id, caption: 'Plan once, eat well all week.' })) as { state: string; revision: number }
    expect(edited).toEqual({ idea: idea.id, state: 'new', revision: 2 })
    expect(await failure(admin().action('handOverIdea', { idea: idea.id }))).toMatchObject({ status: 400 })
    await approve(admin(), idea.id)
    await admin().action('handOverIdea', { idea: idea.id })
    const calls = (await holder.calls()).filter((c) => String(c.input.sourceKey).startsWith(`trends:${idea.id}:`))
    expect(calls.map((c) => c.input.sourceKey)).toEqual([`trends:${idea.id}:2`])
    const stale = await failure(admin().action('editIdea', { idea: idea.id, version: 1, title: 'Older edit' }))
    expect(stale.status).toBe(409)
  })

  it('[S18] lets only reviewers approve, edit, dismiss and hand over ideas', async () => {
    const [one, two] = take(2)
    for (const [name, input] of [
      ['approveIdea', { idea: one!.id, revision: 1 }],
      ['editIdea', { idea: one!.id, title: 'Mine now' }],
      ['dismissIdea', { idea: one!.id }],
      ['handOverIdea', { idea: one!.id }],
    ] as const) {
      expect(await failure(employee().action(name, input))).toMatchObject({ status: 403 })
    }
    const dismissed = (await admin().action('dismissIdea', { idea: two!.id, note: 'Too close to the source' })) as { state: string }
    expect(dismissed.state).toBe('dismissed')
    const seen = (await employee().collection('ideas').list({ where: { run: poolRun }, limit: 10 })) as unknown as IdeaRow[]
    expect(seen.filter((i) => i.id === one!.id || i.id === two!.id).map((i) => i.state).sort()).toEqual(['dismissed', 'new'])
  })

  it('[S24] lets only the person approve and hand over: an agent acting for them may read, edit and dismiss', async () => {
    await fakeHolder('social-post@1', { records: [{ id: '6a7d0000-0000-4000-8000-00000000b003', text: 'draft', author: TEST_PEOPLE.admin.id }], answers: { draft: { result: { id: '6a7d0000-0000-4000-8000-00000000b003' } } } }, admin())
    const [one, two] = take(2)
    const agent = adminAgent()
    expect(await failure(approve(agent, one!.id))).toMatchObject({ status: 403, code: 'people_only' })
    expect(((await admin().collection('ideas').get(one!.id)) as unknown as IdeaRow).state).toBe('new')
    const edited = (await agent.action('editIdea', { idea: one!.id, hook: 'A sharper first line' })) as { revision: number }
    expect(edited.revision).toBe(2)
    expect(await agent.action('ideaDetail', { idea: one!.id })).toMatchObject({ idea: { id: one!.id, revision: 2 } })
    await approve(admin(), one!.id)
    expect(await failure(agent.action('handOverIdea', { idea: one!.id }))).toMatchObject({ status: 403, code: 'people_only' })
    expect(((await admin().collection('ideas').get(one!.id)) as unknown as IdeaRow).handedRef ?? null).toBeNull()
    expect(await agent.action('dismissIdea', { idea: two!.id })).toMatchObject({ state: 'dismissed' })
  })

  it('[S25] approves only the revision the reviewer looked at', async () => {
    const [idea] = take(1) as [IdeaRow]
    await admin().action('editIdea', { idea: idea.id, caption: 'Changed while someone else looked at revision 1' })
    expect(await failure(admin().action('approveIdea', { idea: idea.id, revision: 1 }))).toMatchObject({ status: 409, code: 'idea_changed' })
    const after = (await admin().collection('ideas').get(idea.id)) as unknown as IdeaRow
    expect(after).toMatchObject({ state: 'new', revision: 2 })
    expect(await admin().action('approveIdea', { idea: idea.id, revision: 2 })).toEqual({ idea: idea.id, state: 'approved', revision: 2 })
  })
})
