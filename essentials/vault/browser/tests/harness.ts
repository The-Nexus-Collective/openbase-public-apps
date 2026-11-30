import { Connections } from '../src/connection'
import { derive } from '../src/offscreen'
import { Keyring, type Derive } from '../src/keyring'
import type { Alarms } from '../src/locks'
import { Store, type Area } from '../src/store'
import { fakePlatform, type PlatformOptions } from '../fixtures/platform'

export const REDIRECT = 'https://ckphgbcdlfdeknoepoemikedjbnffpfn.chromiumapp.org/'

export function memoryArea(): Area & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>()
  return {
    data,
    get: async (key) => (data.has(key) ? { [key]: structuredClone(data.get(key)) } : {}),
    set: async (items) => {
      for (const [k, v] of Object.entries(items)) data.set(k, structuredClone(v))
    },
    remove: async (key) => {
      data.delete(key)
    },
  }
}

export const inProcess: Derive = async (profile, personId, password) =>
  (await derive({ target: 'offscreen', type: 'derive', profile, personId, password })).secret

export async function harness(options: Partial<PlatformOptions> = {}) {
  const platform = await fakePlatform({ origin: 'https://app.openbase.one', ...options })
  const clock = { now: Date.now() }
  const local = memoryArea()
  const session = memoryArea()
  const store = new Store(local, session)
  const fetch = (input: RequestInfo | URL, init?: RequestInit) => platform.handle(new Request(input, init))
  const launched: string[] = []
  const launch = async (url: string) => {
    launched.push(url)
    const res = await platform.handle(new Request(url))
    return res.headers.get('location') ?? undefined
  }
  const connections = new Connections({ store, fetch, now: () => clock.now, launch, redirectUri: () => REDIRECT })
  const keyring = new Keyring(store, connections, () => clock.now)
  return { platform, clock, local, session, store, connections, keyring, launched }
}

export function fakeAlarms(onAlarm: (name: string) => Promise<void>): Alarms & { pending: () => string[] } {
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  return {
    create: (name, { when }) => {
      clearTimeout(timers.get(name))
      timers.set(name, setTimeout(() => {
        timers.delete(name)
        void onAlarm(name)
      }, Math.max(0, when - Date.now())))
    },
    clear: (name) => {
      clearTimeout(timers.get(name))
      timers.delete(name)
    },
    pending: () => [...timers.keys()],
  }
}
