import { isLivePersonState } from '../shared/constants'
import { derivePersonOrganization } from './affiliations'
import { listAll, readerGrant, sameStringList, stampReaderApps, todayDate, unionAppIds, type Ctx } from './model'
import { dropErasedPeople } from './people'

/**
 * Daily CRM upkeep (HR Core `runDaily` pattern):
 * 1. Marks affiliations whose `validTo` has passed as ended (and not primary).
 * 2. Re-derives `people.organization` from current primary affiliations.
 * 3. Re-runs dependent purges and pending activity purges for erased people, then deletes+purges
 *    erased people whose `erasedAt` day is before `today` (clearing their history).
 * 4. Reconciles `readerGrants.apps` and restamps any records whose `readerApps` drifted from the grant.
 */
export async function runDaily(
  ctx: Ctx,
  today: string = todayDate(),
): Promise<{
  endedAffiliations: number
  updatedPeople: number
  forgottenActivities: number
  purgedPeople: number
  stampedReaderApps: number
}> {
  const affiliations = await listAll(ctx, 'affiliations')
  const affectedPeople = new Set<string>()
  let endedAffiliations = 0

  for (const a of affiliations) {
    if (!a.ended && a.validTo && a.validTo < today) {
      await ctx.db.collection('affiliations').update(a.id, { ended: true, primary: false })
      affectedPeople.add(a.person)
      endedAffiliations++
    }
  }

  // Also include active people who have future-dated primary affiliations starting today.
  for (const a of affiliations) {
    if (!a.ended && a.primary && a.validFrom && a.validFrom <= today) {
      affectedPeople.add(a.person)
    }
  }

  let updatedPeople = 0
  for (const personId of affectedPeople) {
    const before = await ctx.db.collection('people').get(personId)
    if (!before || !isLivePersonState(before.state)) continue
    const nextOrg = await derivePersonOrganization(ctx, personId, today)
    if ((before.organization ?? null) !== nextOrg) updatedPeople++
  }

  const { forgottenActivities, purgedPeople } = await dropErasedPeople(ctx, today)

  const grant = await readerGrant(ctx)
  const expectedApps = unionAppIds(grant.readers, grant.callers)
  if (grant.id && !sameStringList(grant.apps, expectedApps)) {
    await ctx.db.collection('readerGrants').update(grant.id, { apps: expectedApps })
  }
  const stampedReaderApps = await stampReaderApps(ctx, grant.readers)

  return { endedAffiliations, updatedPeople, forgottenActivities, purgedPeople, stampedReaderApps }
}
