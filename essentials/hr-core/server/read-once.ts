import type { Collections, Ctx } from './model'

/**
 * The records an import step reads again and again for its rows: the company's legal entities, locations, teams,
 * working-time templates, job titles, cost centres and the reader grant, the people, and the org entries and cost
 * splits of the employments it writes. Read once, they are kept for the step and follow its own writes (`follow`); a
 * write that fails drops everything, so a retry reads what is there now. HR Core's upkeep running meanwhile writes
 * none of them but fields derived for others (the apps that may read them, time zones, a person's managers and state)
 * and the next personnel number of a legal entity; a hire that numbers people plans again when it meets a newer legal
 * entity (`hireOf` in the import).
 */
const KEPT = new Set<keyof Collections & string>(['legalEntities', 'locations', 'teams', 'workingTimeTemplates', 'jobTitles', 'costCenters', 'readerGrants', 'orgAssignments', 'costShares', 'employees'])

const READS = new Set(['get', 'list', 'count'])

type Row = { id: string }
type Written = { op: 'insert' | 'update' | 'delete' | 'other'; id?: string; record?: Row }
type ListArgs = { where?: unknown; orderBy?: unknown; offset?: number; limit?: number }
type Read = { promise: Promise<unknown>; value?: unknown; settled: boolean }

const wrapped = new WeakMap<Ctx, Ctx>()
const wrappers = new WeakSet<Ctx>()

const settledRead = (value: unknown): Read => ({ promise: Promise.resolve(value), value, settled: true })

/** The step's context, reading the kept collections once: the same one for every row of the step, so caches keyed by the context still hold. */
export function readingOnce(ctx: Ctx): Ctx {
  if (wrappers.has(ctx)) return ctx
  const known = wrapped.get(ctx)
  if (known) return known
  const kept = new Map<string, Map<string, Read>>()
  const readsOf = (collection: string) => {
    let reads = kept.get(collection)
    if (!reads) kept.set(collection, (reads = new Map()))
    return reads
  }
  const getKey = (id: string) => `get:${JSON.stringify([id])}`

  /**
   * What the step's own writes do to what it holds of a collection: a record written is what a read of it answers
   * now. Lists and counts go, except a whole list without a filter that one new record joins: the newest come first,
   * as a read gives them.
   */
  const follow = (collection: string, writes: readonly Written[]) => {
    const reads = kept.get(collection)
    if (!reads) return
    if (writes.some((w) => w.op === 'other')) {
      reads.clear()
      return
    }
    const joining = writes.length === 1 && writes[0]!.op === 'insert' ? writes[0]!.record : undefined
    for (const [key, read] of [...reads]) {
      if (key.startsWith('get:')) continue
      const args = key.startsWith('list:') ? (JSON.parse(key.slice('list:'.length)) as [ListArgs?])[0] : undefined
      const whole = key.startsWith('list:') && !args?.where && !args?.orderBy && !args?.offset
      const rows = read.settled ? (read.value as Row[]) : null
      // A list that filled its page may go on past it, so it is read again.
      if (joining && whole && rows && (args?.limit === undefined || rows.length < args.limit)) reads.set(key, settledRead([joining, ...rows]))
      else reads.delete(key)
    }
    for (const w of writes) {
      if (w.id && w.record) reads.set(getKey(w.id), settledRead(w.record))
      else if (w.id) reads.delete(getKey(w.id))
    }
  }

  const failing = async <T>(write: () => Promise<T>): Promise<T> => {
    try {
      return await write()
    } catch (err) {
      kept.clear()
      throw err
    }
  }

  const db = ctx.db
  const collection = (name: keyof Collections & string) => {
    const client = db.collection(name)
    if (!KEPT.has(name)) return client
    return new Proxy(client, {
      get(target, prop) {
        const value = Reflect.get(target, prop) as unknown
        if (typeof value !== 'function') return value
        const call = value as (...args: unknown[]) => Promise<unknown>
        if (typeof prop === 'string' && READS.has(prop)) {
          return async (...args: unknown[]) => {
            const reads = readsOf(name)
            const key = `${prop}:${JSON.stringify(args)}`
            let read = reads.get(key)
            if (!read) {
              const fresh: Read = { promise: call.apply(target, args), settled: false }
              fresh.promise.then(
                (v) => Object.assign(fresh, { value: v, settled: true }),
                () => reads.get(key) === fresh && reads.delete(key),
              )
              reads.set(key, (read = fresh))
            }
            // Each caller gets a copy of its own: a record one row changes in memory is not what the next row reads.
            return structuredClone(await read.promise)
          }
        }
        return async (...args: unknown[]) => {
          const result = await failing(() => call.apply(target, args))
          const id = typeof args[0] === 'string' ? args[0] : undefined
          if (prop === 'insert') follow(name, [{ op: 'insert', id: (result as Row).id, record: structuredClone(result as Row) }])
          else if (prop === 'update') follow(name, [{ op: 'update', id, record: structuredClone(result as Row) }])
          else if (prop === 'delete') follow(name, [{ op: 'delete', id }])
          else follow(name, [{ op: 'other' }])
          return result
        }
      },
    })
  }

  const readOnceDb = new Proxy(db, {
    get(target, prop) {
      if (prop === 'collection') return collection
      if (prop === 'atomic') {
        return async (input: Parameters<Ctx['db']['atomic']>[0]) => {
          const answer = await failing(() => target.atomic(input))
          const by = new Map<string, Written[]>()
          input.operations.forEach((o, i) => {
            const result = answer.results[i] as Row | { deleted: boolean } | undefined
            const record = result && 'id' in result ? structuredClone(result) : undefined
            const id = 'id' in o && typeof o.id === 'string' ? o.id : record?.id
            const w: Written = o.op === 'insert' ? { op: 'insert', id: record?.id, record } : o.op === 'update' ? { op: 'update', id, record } : o.op === 'delete' ? { op: 'delete', id } : { op: 'other' }
            by.set(o.collection, [...(by.get(o.collection) ?? []), w])
          })
          for (const [c, writes] of by) follow(c, writes)
          return answer
        }
      }
      const value = Reflect.get(target, prop) as unknown
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value
    },
  })
  const out = new Proxy(ctx, {
    get(target, prop) {
      if (prop === 'db') return readOnceDb
      const value = Reflect.get(target, prop) as unknown
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value
    },
  })
  wrapped.set(ctx, out)
  wrappers.add(out)
  return out
}
