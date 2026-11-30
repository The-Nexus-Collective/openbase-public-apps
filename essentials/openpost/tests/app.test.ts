import { beforeAll, describe, expect, it } from 'vitest'
import { createTestClient, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { nextSlot, problems, type Channel, type ChannelOptions, type Post, type PostDetail, type Variant } from '../shared/openpost'

type Failure = { status?: number; code?: string; message?: string; issues?: string[] }

async function failure(call: Promise<unknown>): Promise<Failure> {
  try {
    await call
  } catch (err) {
    return err as Failure
  }
  throw new Error('expected the call to be refused')
}

const admin = () => createTestClient(app, { as: 'admin' })
const employee = () => createTestClient(app, { as: 'employee' })
const colleague = () => createTestClient(app, { as: 'colleague' })
type Client = ReturnType<typeof admin>

const EMPLOYEE = TEST_PEOPLE.employee.id
const MASTODON = 'https://mastodon.example.com'
const PERSONAL = 'test-mastodon'
const WORKSPACE = 'test-mastodon-workspace'

let n = 0
const unique = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${++n}-${Math.random().toString(36).slice(2, 6)}`

const answer = (match: string, status: number, body: unknown, headers: Record<string, string> = {}) => ({ match, status, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })

async function script(...answers: ReturnType<typeof answer>[]): Promise<void> {
  await admin().http.script(answers, { reset: true })
}

/** A Mastodon channel on the given test account; the network is asked who the account is. */
async function channel(as: Client, account: string, options: Record<string, unknown> = {}): Promise<Channel> {
  const id = unique('acct')
  await script(answer(`GET ${MASTODON}/api/v1/accounts/verify_credentials`, 200, { id, acct: `${id}@mastodon.example.com`, display_name: `Team ${id}`, url: `${MASTODON}/@${id}` }))
  return (await as.action('addChannel', { network: 'mastodon', account, identity: id, ...options })) as Channel
}

async function draft(as: Client, channels: string[], input: Record<string, unknown> = {}): Promise<PostDetail> {
  return (await as.action('savePost', { text: `Hello ${unique('post')}`, channels, ...input })) as PostDetail
}

const variantOf = async (as: Client, post: string) => ((await as.action('postDetail', { id: post })) as PostDetail).variants[0]!
const postOf = async (as: Client, post: string) => ((await as.action('postDetail', { id: post })) as PostDetail).post
const notices = async (as: Client, post: string) => (await as.notifications.list({ limit: 100 })).items.filter((i) => i.path === `/posts/${post}`).map((i) => i.title)
const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString()

async function publishNow(variant: string, trigger: 'publish' | 'publishOwn' = 'publish'): Promise<void> {
  await admin().triggers.fire(trigger, `variant:${variant}`)
  await admin().triggers.settle()
}

beforeAll(async () => {
  const options = (await admin().action('findChannels', { network: 'mastodon' })) as ChannelOptions
  if (options.origins.some((o) => o.status !== 'approved')) await admin().http.decide(MASTODON, 'approved')
})

describe('channels', () => {
  it('[S1] asks an admin to approve requests to a network, and lists the accounts and who they post as once approved', async () => {
    const before = (await admin().action('findChannels', { network: 'bluesky' })) as ChannelOptions
    expect(before.accounts.map((a) => [a.id, a.scope, a.identities])).toEqual([
      ['test-bluesky', 'personal', null],
      ['test-bluesky-workspace', 'workspace', null],
    ])
    expect(before.origins).toEqual([{ origin: 'https://bluesky.example.com', status: 'pending' }])
    const refused = await failure(employee().action('addChannel', { network: 'bluesky', account: 'test-bluesky', identity: 'did:plc:x' }))
    expect(refused.status).toBe(409)
    expect(refused.message).toMatch(/approve requests to https:\/\/bluesky\.example\.com/)

    await admin().http.decide('https://bluesky.example.com', 'approved')
    await script(
      answer('GET https://bluesky.example.com/xrpc/com.atproto.server.getSession', 200, { did: 'did:plc:own', handle: 'own.example.com' }),
      answer('GET https://bluesky.example.com/xrpc/com.atproto.server.getSession', 200, { did: 'did:plc:team', handle: 'team.example.com' }),
    )
    const after = (await admin().action('findChannels', { network: 'bluesky' })) as ChannelOptions
    expect(after.accounts.map((a) => a.identities?.map((i) => i.handle))).toEqual([['@own.example.com'], ['@team.example.com']])
    expect(after.origins).toEqual([{ origin: 'https://bluesky.example.com', status: 'approved' }])
  })

  it('[S2] workspace channels are added by publishers, a person adds their own account for themselves only', async () => {
    const refused = await failure(channel(employee(), WORKSPACE))
    expect(refused.status).toBe(403)
    const own = await channel(employee(), PERSONAL, { timezone: 'Europe/Berlin' })
    expect(own).toMatchObject({ scope: 'personal', addedBy: EMPLOYEE, origin: MASTODON, timezone: 'Europe/Berlin' })
    expect(own.approval ?? null).toBeNull()
    const team = await channel(admin(), WORKSPACE, { approval: true, name: 'Acme on Mastodon' })
    expect(team).toMatchObject({ scope: 'workspace', name: 'Acme on Mastodon', approval: true })

    expect((await failure(colleague().action('updateChannel', { id: own.id, name: 'Mine now' }))).status).toBe(403)
    expect((await failure(employee().action('updateChannel', { id: team.id, approval: false }))).status).toBe(403)
    expect(await employee().action('updateChannel', { id: own.id, name: 'My Mastodon' })).toMatchObject({ name: 'My Mastodon' })
  })

  it('[S3] a profile is a channel once; adding it again is refused, adding it after it was removed brings it back', async () => {
    const id = unique('acct')
    const who = answer(`GET ${MASTODON}/api/v1/accounts/verify_credentials`, 200, { id, acct: id })
    await script(who, who)
    const first = (await admin().action('addChannel', { network: 'mastodon', account: WORKSPACE, identity: id })) as Channel
    const again = await failure(admin().action('addChannel', { network: 'mastodon', account: WORKSPACE, identity: id }))
    expect(again.status).toBe(409)

    await admin().action('removeChannel', { id: first.id })
    await script(who)
    const back = (await admin().action('addChannel', { network: 'mastodon', account: WORKSPACE, identity: id, name: 'Back' })) as Channel
    expect(back).toMatchObject({ id: first.id, name: 'Back' })
    expect(back.archived ?? null).toBeNull()
  })
})

describe('writing and planning', () => {
  it('[S4] only the person whose account it is posts on a personal channel', async () => {
    const own = await channel(employee(), PERSONAL)
    const refused = await failure(draft(colleague(), [own.id]))
    expect(refused.status).toBe(403)
    const mine = await draft(employee(), [own.id])
    expect(mine.variants.map((v) => [v.channel, v.kind, v.state])).toEqual([[own.id, 'post', 'draft']])
  })

  it('[S5] a post is planned only when it fits every channel, and says what does not fit', async () => {
    const team = await channel(admin(), WORKSPACE)
    const long = await draft(admin(), [team.id], { text: 'x'.repeat(501) })
    const refused = await failure(admin().action('schedulePost', { id: long.post.id, when: 'now' }))
    expect(refused.status).toBe(400)
    expect(refused.issues).toEqual([`${team.name}: The text is longer than 500 characters`])
    expect(problems('mastodon', { kind: 'post', text: 'x'.repeat(500) }, [])).toEqual([])

    const fixed = (await admin().action('savePost', { id: long.post.id, channels: [team.id], variants: [{ channel: team.id, text: 'Short for Mastodon' }] })) as PostDetail
    expect(fixed.variants[0]).toMatchObject({ text: 'Short for Mastodon', state: 'draft' })
    expect(await admin().action('schedulePost', { id: long.post.id, when: 'at', at: inHours(3) })).toMatchObject({ state: 'scheduled', scheduled: 1, review: 0 })
    const past = await failure(admin().action('schedulePost', { id: long.post.id, when: 'at', at: inHours(-3) }))
    expect(past.status).toBe(400)
  })

  it('[S6] on a channel that needs approval a post by someone without the publisher role waits; a publisher approves it', async () => {
    const team = await channel(admin(), WORKSPACE, { approval: true })
    const post = await draft(employee(), [team.id])
    expect(await employee().action('schedulePost', { id: post.post.id, when: 'at', at: inHours(5) })).toMatchObject({ state: 'review', review: 1 })
    expect(await notices(admin(), post.post.id)).toEqual(['A post waits for your approval'])
    expect((await failure(employee().action('approvePost', { id: post.post.id }))).status).toBe(403)

    expect(await admin().action('approvePost', { id: post.post.id })).toMatchObject({ state: 'scheduled', scheduled: 1 })
    expect(await postOf(admin(), post.post.id)).toMatchObject({ state: 'scheduled', reviewer: TEST_PEOPLE.admin.id })
    expect((await failure(admin().action('approvePost', { id: post.post.id }))).status).toBe(409)
  })

  it('[S7] a publisher sends a waiting post back with a note; it is a draft again and its author is told', async () => {
    const team = await channel(admin(), WORKSPACE, { approval: true })
    const post = await draft(employee(), [team.id])
    await employee().action('schedulePost', { id: post.post.id, when: 'at', at: inHours(5) })
    expect((await failure(employee().action('rejectPost', { id: post.post.id, note: 'no' }))).status).toBe(403)
    expect(await admin().action('rejectPost', { id: post.post.id, note: 'Please add the link' })).toMatchObject({ state: 'draft', reviewNote: 'Please add the link' })
    expect(await notices(employee(), post.post.id)).toEqual(['Twój post został zwrócony'])
    expect((await variantOf(employee(), post.post.id)).state).toBe('draft')
  })

  it('[S8] the queue puts a post on the next free posting time of its channel', async () => {
    const team = await channel(admin(), WORKSPACE)
    const slots = { days: [0, 1, 2, 3, 4, 5, 6], times: ['09:00', '17:30'] }
    expect((await failure(admin().action('updateChannel', { id: team.id, slots: { days: [9], times: ['25:00'] } }))).status).toBe(400)
    await admin().action('updateChannel', { id: team.id, slots, timezone: 'Europe/Berlin' })
    const first = await draft(admin(), [team.id])
    const second = await draft(admin(), [team.id])
    const a = (await admin().action('schedulePost', { id: first.post.id, when: 'queue' })) as { at: string }
    const b = (await admin().action('schedulePost', { id: second.post.id, when: 'queue' })) as { at: string }
    const after = new Date(Date.now() + 60_000)
    const expected = nextSlot(slots, 'Europe/Berlin', after, new Set())!
    expect(new Date(a.at).getTime()).toBe(expected.getTime())
    expect(new Date(b.at).getTime()).toBe(nextSlot(slots, 'Europe/Berlin', after, new Set([a.at.slice(0, 16)]))!.getTime())

    const none = await channel(admin(), WORKSPACE)
    const third = await draft(admin(), [none.id])
    expect((await failure(admin().action('schedulePost', { id: third.post.id, when: 'queue' }))).status).toBe(409)
  })

  it('[S9] taking a post back makes it a draft; removing a channel cancels what was planned on it', async () => {
    const team = await channel(admin(), WORKSPACE)
    const post = await draft(admin(), [team.id])
    await admin().action('schedulePost', { id: post.post.id, when: 'at', at: inHours(2) })
    expect(await admin().action('unschedulePost', { id: post.post.id })).toMatchObject({ state: 'draft' })
    expect((await failure(admin().action('unschedulePost', { id: post.post.id }))).status).toBe(409)

    await admin().action('schedulePost', { id: post.post.id, when: 'at', at: inHours(2) })
    expect(await admin().action('removeChannel', { id: team.id })).toEqual({ removed: true, cancelled: 1 })
    expect((await variantOf(admin(), post.post.id)).state).toBe('cancelled')
    expect(await postOf(admin(), post.post.id)).toMatchObject({ state: 'draft' })
    await admin().triggers.settle()
    expect((await variantOf(admin(), post.post.id)).state).toBe('cancelled')
  })
})

describe('publishing', () => {
  it('[S10] a planned post goes out at its time and keeps the address of what was published', async () => {
    const team = await channel(admin(), WORKSPACE)
    const post = await draft(employee(), [team.id], { text: 'Our news' })
    await employee().action('schedulePost', { id: post.post.id, when: 'at', at: inHours(1) })
    const v = await variantOf(employee(), post.post.id)
    await script(answer(`POST ${MASTODON}/api/v1/statuses`, 200, { id: '1101', url: `${MASTODON}/@team/1101` }))
    await publishNow(v.id)
    expect(await variantOf(employee(), post.post.id)).toMatchObject({ state: 'published', remoteId: '1101', url: `${MASTODON}/@team/1101`, tries: 1 })
    expect(await postOf(employee(), post.post.id)).toMatchObject({ state: 'published', publishedAt: expect.any(String) })
    expect((await failure(employee().action('savePost', { id: post.post.id, channels: [team.id], text: 'changed' }))).status).toBe(409)

    const range = (await employee().action('calendar', { from: inHours(-1), to: inHours(2) })) as { post: Post; variants: Pick<Variant, 'state' | 'url'>[] }[]
    expect(range.find((r) => r.post.id === post.post.id)?.variants).toEqual([expect.objectContaining({ state: 'published', url: `${MASTODON}/@team/1101` })])
  })

  it('[S11] an image the network still processes is published over several runs, each continuing the last', async () => {
    const team = await channel(admin(), WORKSPACE)
    const file = await employee().files.upload(new Blob([new Uint8Array([137, 80, 78, 71, 1, 2, 3])], { type: 'image/png' }), { collection: 'media', field: 'file', name: 'chart.png' })
    const post = await draft(employee(), [team.id], { media: [{ file, alt: 'A chart' }] })
    expect(post.media.map((m) => [m.file.name, m.alt, m.position])).toEqual([['chart.png', 'A chart', 0]])
    await employee().action('schedulePost', { id: post.post.id, when: 'at', at: inHours(1) })
    const v = await variantOf(employee(), post.post.id)

    await script(answer(`POST ${MASTODON}/api/v2/media`, 202, { id: 'm1', url: null }))
    await publishNow(v.id)
    expect(await variantOf(employee(), post.post.id)).toMatchObject({ state: 'publishing', step: { media: ['m1'], pending: ['m1'] } })
    expect(await postOf(employee(), post.post.id)).toMatchObject({ state: 'publishing' })

    await script(answer(`GET ${MASTODON}/api/v1/media/m1`, 206, { id: 'm1', url: null }))
    await publishNow(v.id)
    expect(await variantOf(employee(), post.post.id)).toMatchObject({ state: 'publishing', tries: 2 })

    await script(answer(`GET ${MASTODON}/api/v1/media/m1`, 200, { id: 'm1', url: 'https://files.example.com/m1.png' }), answer(`POST ${MASTODON}/api/v1/statuses`, 200, { id: '1102', url: `${MASTODON}/@team/1102` }))
    await publishNow(v.id)
    const published = await variantOf(employee(), post.post.id)
    expect(published).toMatchObject({ state: 'published', remoteId: '1102' })
    expect(published.step ?? null).toBeNull()
  })

  it('[S12] when the network refuses, the post failed there and its author is told; trying again publishes it', async () => {
    const team = await channel(admin(), WORKSPACE)
    const post = await draft(employee(), [team.id])
    await employee().action('schedulePost', { id: post.post.id, when: 'at', at: inHours(1) })
    const v = await variantOf(employee(), post.post.id)
    await script(answer(`POST ${MASTODON}/api/v1/statuses`, 422, { error: 'Validation failed: Text character limit' }))
    await publishNow(v.id)
    expect(await variantOf(employee(), post.post.id)).toMatchObject({ state: 'failed', error: 'Mastodon answered 422: Validation failed: Text character limit' })
    expect(await postOf(employee(), post.post.id)).toMatchObject({ state: 'failed' })
    expect(await notices(employee(), post.post.id)).toEqual([`Nie udało się opublikować posta na ${team.name}`])

    await script(answer(`POST ${MASTODON}/api/v1/statuses`, 200, { id: '1103', url: `${MASTODON}/@team/1103` }))
    expect(await employee().action('retryPost', { id: post.post.id })).toMatchObject({ scheduled: 1 })
    await admin().triggers.settle()
    expect(await variantOf(employee(), post.post.id)).toMatchObject({ state: 'published', remoteId: '1103' })
    expect((await failure(employee().action('retryPost', { id: post.post.id }))).status).toBe(409)
  })

  it('[S13] a rate limit only delays publishing; nothing is created twice', async () => {
    const team = await channel(admin(), WORKSPACE)
    const post = await draft(admin(), [team.id])
    await admin().action('schedulePost', { id: post.post.id, when: 'at', at: inHours(1) })
    const v = await variantOf(admin(), post.post.id)
    await script(answer(`POST ${MASTODON}/api/v1/statuses`, 429, { error: 'Too many requests' }, { 'retry-after': '120' }))
    await publishNow(v.id)
    expect(await variantOf(admin(), post.post.id)).toMatchObject({ state: 'publishing', error: 'Mastodon answered 429: Too many requests' })
    await script(answer(`POST ${MASTODON}/api/v1/statuses`, 200, { id: '1104' }))
    await publishNow(v.id)
    const published = await variantOf(admin(), post.post.id)
    expect(published).toMatchObject({ state: 'published', remoteId: '1104' })
    expect(published.error ?? null).toBeNull()
  })

  it('[S14] a post on a person\'s own channel goes out as that person', async () => {
    const own = await channel(employee(), PERSONAL)
    const post = await draft(employee(), [own.id])
    await employee().action('schedulePost', { id: post.post.id, when: 'at', at: inHours(1) })
    const v = await variantOf(employee(), post.post.id)
    await script(answer(`POST ${MASTODON}/api/v1/statuses`, 200, { id: '1105' }))
    await publishNow(v.id, 'publishOwn')
    expect(await variantOf(employee(), post.post.id)).toMatchObject({ state: 'published', remoteId: '1105' })
  })

  it('[S15] a post is deleted by its author or a publisher, never while it is being published', async () => {
    const team = await channel(admin(), WORKSPACE)
    const post = await draft(employee(), [team.id])
    expect((await failure(colleague().action('deletePost', { id: post.post.id }))).status).toBe(403)
    expect(await employee().action('deletePost', { id: post.post.id })).toEqual({ deleted: true })
    expect((await failure(employee().action('postDetail', { id: post.post.id }))).status).toBe(404)

    const other = await draft(employee(), [team.id])
    await employee().action('schedulePost', { id: other.post.id, when: 'at', at: inHours(1) })
    const v = await variantOf(employee(), other.post.id)
    await script(answer(`POST ${MASTODON}/api/v2/media`, 202, { id: 'm2' }))
    await employee().action('savePost', { id: other.post.id, channels: [team.id], media: [{ file: await employee().files.upload(new Blob([new Uint8Array([1])], { type: 'image/png' }), { collection: 'media', field: 'file', name: 'a.png' }) }] })
    await employee().action('schedulePost', { id: other.post.id, when: 'at', at: inHours(1) })
    await publishNow(v.id)
    expect((await variantOf(employee(), other.post.id)).state).toBe('publishing')
    expect((await failure(admin().action('deletePost', { id: other.post.id }))).status).toBe(409)
  })
})

describe('handed-over drafts (social-post@1)', () => {
  it('[S16] text another app hands over becomes one draft of the caller, without channels, however often it is handed over', async () => {
    const key = unique('trends:idea')
    const first = (await employee().action('draftPost', { text: 'Plan once, eat well all week.', sourceKey: key })) as { id: string }
    const again = (await employee().action('draftPost', { text: 'Plan once, eat well all week.', sourceKey: key })) as { id: string }
    expect(again.id).toBe(first.id)
    const post = await postOf(employee(), first.id)
    expect(post).toMatchObject({ text: 'Plan once, eat well all week.', state: 'draft', author: EMPLOYEE })
    expect(post.channels ?? []).toEqual([])
    const [a, b] = (await Promise.all([
      colleague().action('draftPost', { text: 'Second', sourceKey: `${key}:2` }),
      colleague().action('draftPost', { text: 'Second', sourceKey: `${key}:2` }),
    ])) as Array<{ id: string }>
    expect(a!.id).toBe(b!.id)
    expect((await failure(employee().action('draftPost', { text: 'x', sourceKey: '   ' }))).status).toBe(400)
  })
})
