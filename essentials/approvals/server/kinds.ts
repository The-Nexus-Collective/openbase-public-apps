import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { learnAttributes, parseKinds, readAttributes } from '../shared/kinds'
import type { Attributes } from '../shared/rules'
import { forbidden, invalid, type Ctx } from './model'

const named = (names: unknown) => Boolean(names && typeof names === 'object' && Object.keys(names).length)

/**
 * The calling app names the kinds it asks about and their attributes (approval@1 describe, OPEN-267 #23), so approval
 * admins choose them in a policy by name. The list replaces what the app named before; a kind it no longer names
 * stays only if a request taught it, without names.
 */
export const describe = defineAction(
  app,
  {
    title: 'Name the kinds of requests',
    description:
      'A calling app names the kinds it asks about and the attributes it sends with them, in every language it speaks, so approval admins choose them by name in a policy (approval@1 describe). Only an app calling as itself; the list replaces the one it sent before. Answers how many kinds it named.',
    effect: 'write',
    input: {
      kinds: f.json({ required: true, label: 'Kinds', description: '[{ "kind": "time-week", "names": { "en": "Week with exceptions", "de": "Woche mit Ausnahmen" } }]' }),
      attributes: f.json({ label: 'Attributes', description: '[{ "key": "workedHours", "names": { "en": "Hours worked" }, "type": "number", "kinds": ["time-week"] }]; without kinds, sent with every kind named.' }),
      values: f.json({ label: 'Values', description: 'Names of the words a word attribute takes: [{ "attribute": "pay", "value": "yes", "names": { "en": "Yes" } }].' }),
    },
    output: { kinds: f.number({ required: true }) },
  },
  async (input, ctx) => {
    const caller = ctx.user.app
    if (!caller) throw forbidden('Apps name their kinds as themselves: call approval@1 describe from a trigger or schedule that runs as the app')
    const parsed = parseKinds(input)
    if (!parsed.ok) throw invalid('The kinds are not complete', parsed.issues)
    const rows = ctx.db.collection('kinds')
    const have = await rows.list({ where: { callerApp: caller.id }, limit: 500 })
    for (const k of parsed.value) {
      const old = have.find((r) => r.kind === k.kind)
      const values = { callerApp: caller.id, kind: k.kind, names: k.names, attributes: k.attributes }
      if (old) await rows.update(old.id, values)
      else await rows.insert(values)
    }
    for (const old of have) if (!parsed.value.some((k) => k.kind === old.kind) && named(old.names)) await rows.update(old.id, { names: {} })
    return { kinds: parsed.value.length }
  },
)

/**
 * Keeps the kind of a request in the catalogue, so it can be chosen even if the app never named it: by its word,
 * with the attribute keys the request carried. A kind the app named keeps exactly the attributes it named.
 */
export async function learnKind(ctx: Ctx, callerApp: string, kind: string, attributes: Attributes): Promise<void> {
  const rows = ctx.db.collection('kinds')
  const [old] = await rows.list({ where: { callerApp, kind }, limit: 1 })
  if (old && named(old.names)) return
  const have = readAttributes(old?.attributes)
  const next = learnAttributes(have, attributes)
  if (old && next === have) return
  try {
    if (old) await rows.update(old.id, { attributes: next })
    else await rows.insert({ callerApp, kind, names: {}, attributes: next })
  } catch {
    // Two requests of a new kind at once: the other one kept it. The catalogue only helps choosing; the request stands.
  }
}
