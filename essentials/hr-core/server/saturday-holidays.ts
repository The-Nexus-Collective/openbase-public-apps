import { owesDayForSaturdayHoliday } from '../shared/countries'
import { addDays } from '../shared/dates'
import { SATURDAY_TEXT, saturdayHolidaysDue, type NoticeLang } from '../shared/saturday-holidays'
import { companyHr, dateIn } from './reminders'
import { listAll, type Ctx } from './model'
import type { Days } from './zones'

const LANGS: readonly NoticeLang[] = ['en', 'de', 'pl', 'nb']

/**
 * Tells HR of each legal entity in a country where a holiday on a Saturday
 * owes another day off (Poland, PQ10) about such a holiday, from two months
 * before it: HR of the whole company and the HR teams covering the legal
 * entity, once per legal entity and date. Only legal entities that employ
 * someone; holidays from the OS calendar of the legal entity's country.
 */
export async function sendSaturdayHolidays(ctx: Ctx, days: Pick<Days, 'ofLegalEntity'>): Promise<number> {
  const entities = (await listAll(ctx, 'legalEntities')).filter((l) => owesDayForSaturdayHoliday(l.country) && (!l.dissolvedOn || l.dissolvedOn > days.ofLegalEntity(l.id)))
  if (!entities.length) return 0
  const employing = new Set((await listAll(ctx, 'employments')).filter((e) => e.state !== 'left').map((e) => e.legalEntity))
  const active = entities.filter((l) => employing.has(l.id))
  if (!active.length) return 0
  const [hr, teams] = await Promise.all([companyHr(ctx), listAll(ctx, 'hrTeams')])
  const years = [...new Set(active.flatMap((l) => [days.ofLegalEntity(l.id), addDays(days.ofLegalEntity(l.id), 60)]).map((d) => Number(d.slice(0, 4))))]
  const names = new Map<string, Map<string, Record<NoticeLang, string>>>()
  let sent = 0
  for (const entity of active) {
    const country = entity.country!
    if (!names.has(country)) {
      const byDate = new Map<string, Record<NoticeLang, string>>()
      for (const year of years) {
        for (const lang of LANGS) {
          for (const h of await ctx.calendar.holidays(year, { country, language: lang })) {
            const entry = byDate.get(h.date) ?? ({} as Record<NoticeLang, string>)
            entry[lang] = h.name
            byDate.set(h.date, entry)
          }
        }
      }
      names.set(country, byDate)
    }
    const byDate = names.get(country)!
    const due = saturdayHolidaysDue([...byDate.keys()].map((date) => ({ date })), days.ofLegalEntity(entity.id))
    if (!due.length) continue
    const to = [...new Set([...hr, ...teams.filter((t) => (t.legalEntities ?? []).includes(entity.id)).flatMap((t) => t.people ?? [])])]
    if (!to.length) continue
    for (const { date } of due) {
      const name = byDate.get(date)!
      const text = (lang: NoticeLang) => SATURDAY_TEXT[lang].title(entity.name, name[lang] ?? name.en, dateIn(lang, date))
      await ctx.notify({
        to,
        record: { collection: 'legalEntities', id: entity.id },
        title: text('en'),
        body: SATURDAY_TEXT.en.body,
        translations: Object.fromEntries((['de', 'pl', 'nb'] as const).map((l) => [l, { title: text(l), body: SATURDAY_TEXT[l].body }])),
        path: '/settings',
        key: `saturday-holiday:${entity.id}:${date}`,
        group: `legal-entity:${entity.id}`,
      })
      sent++
    }
  }
  return sent
}
