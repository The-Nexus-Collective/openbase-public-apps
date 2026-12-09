import { reportingEntities, sgb9ReportDue } from '../shared/sgb9'
import { companyHr, dateIn, type Lang } from './reminders'
import { listAll, type Ctx, type Rec } from './model'

const TEXT: Record<'en' | 'de' | 'pl' | 'nb', { title: (entity: string, year: number, date: string) => string; body: string }> = {
  en: {
    title: (e, y, d) => `${e}: report severely disabled employees for ${y} by ${d} (§ 163 SGB IX)`,
    body: 'Employers with 20 or more workplaces report them to the Federal Employment Agency. The list is on the People page under “Severe disability list”.',
  },
  de: {
    title: (e, y, d) => `${e}: Anzeige schwerbehinderter Beschäftigter für ${y} bis ${d} (§ 163 SGB IX)`,
    body: 'Arbeitgeber mit mindestens 20 Arbeitsplätzen zeigen sie der Bundesagentur für Arbeit an. Die Liste steht auf der Seite Personen unter „Schwerbehinderten-Liste“.',
  },
  pl: {
    title: (e, y, d) => `${e}: zgłoszenie pracowników z ciężką niepełnosprawnością za ${y} do ${d} (§ 163 SGB IX)`,
    body: 'Pracodawcy w Niemczech z co najmniej 20 stanowiskami pracy zgłaszają ich do Federalnej Agencji Pracy. Lista jest na stronie Osoby, w pozycji „Lista osób z niepełnosprawnością”.',
  },
  nb: {
    title: (e, y, d) => `${e}: meld ansatte med alvorlig funksjonsnedsettelse for ${y} innen ${d} (§ 163 SGB IX)`,
    body: 'Arbeidsgivere i Tyskland med minst 20 arbeidsplasser melder dem til det føderale arbeidsbyrået. Listen står på siden Personer under «Liste over alvorlig funksjonshemmede».',
  },
}

/**
 * Who hears of a legal entity's report (OPEN-261): the HR teams that may open the list for all of it, the whole
 * company or that legal entity with the personal-details and export rights. Only where no such team exists, HR of
 * the whole company (the hr role and workspace admins), so a company that splits HR by legal entity tells the HR
 * who handles it.
 */
export function reportRecipients(teams: readonly Pick<Rec<'hrTeams'>, 'people' | 'everywhere' | 'legalEntities' | 'personalDetails' | 'export'>[], entity: string, company: readonly string[]): string[] {
  const own = teams.filter((t) => t.personalDetails && t.export && (t.everywhere || (t.legalEntities ?? []).includes(entity))).flatMap((t) => [...(t.people ?? [])])
  return [...new Set(own.length ? own : company)]
}

/** Tells the HR of each German legal entity that may have to report for the past year, once a year, a month before 31 March. */
export async function sendDisabilityReportReminder(ctx: Ctx, today: string): Promise<number> {
  const due = sgb9ReportDue(today)
  if (!due) return 0
  const entities = await listAll(ctx, 'legalEntities')
  const reporting = new Set(reportingEntities(entities, await listAll(ctx, 'employments'), due.year, due.minWorkplaces))
  if (!reporting.size) return 0
  const [teams, company] = await Promise.all([listAll(ctx, 'hrTeams'), companyHr(ctx)])
  let sent = 0
  for (const entity of entities.filter((l) => reporting.has(l.id))) {
    const to = reportRecipients(teams, entity.id, company)
    if (!to.length) continue
    const text = (lang: Lang) => TEXT[lang].title(entity.name, due.year, dateIn(lang, due.dueOn))
    await ctx.notify({
      to,
      record: { collection: 'legalEntities', id: entity.id },
      title: text('en'),
      body: TEXT.en.body,
      translations: Object.fromEntries((['de', 'pl', 'nb'] as const).map((l) => [l, { title: text(l), body: TEXT[l].body }])),
      path: '/',
      key: `sgb9-report:${entity.id}:${due.year}`,
      group: `legal-entity:${entity.id}`,
    })
    sent++
  }
  return sent
}
