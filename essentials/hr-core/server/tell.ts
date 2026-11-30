import type { Ctx } from './model'

export type ChangeKind = 'person' | 'employment' | 'org' | 'workingTime' | 'details'

const TEXT: Record<ChangeKind, Record<'en' | 'de' | 'pl' | 'nb', string>> = {
  person: { en: 'HR changed your name or contact details', de: 'HR hat deinen Namen oder deine Kontaktdaten geändert', pl: 'HR zmienił Twoje imię lub dane kontaktowe', nb: 'HR har endret navnet eller kontaktinformasjonen din' },
  employment: { en: 'HR changed your employment', de: 'HR hat deine Beschäftigung geändert', pl: 'HR zmienił Twoje zatrudnienie', nb: 'HR har endret arbeidsforholdet ditt' },
  org: { en: 'HR changed your team, manager, job or location', de: 'HR hat dein Team, deine Führungskraft, Stelle oder deinen Standort geändert', pl: 'HR zmienił Twój zespół, przełożonego, stanowisko lub lokalizację', nb: 'HR har endret teamet, lederen, stillingen eller arbeidsstedet ditt' },
  workingTime: { en: 'HR changed your working time', de: 'HR hat deine Arbeitszeit geändert', pl: 'HR zmienił Twój czas pracy', nb: 'HR har endret arbeidstiden din' },
  details: { en: 'HR changed your personal details', de: 'HR hat deine persönlichen Daten geändert', pl: 'HR zmienił Twoje dane osobowe', nb: 'HR har endret personopplysningene dine' },
}

/**
 * Tells a person that HR changed their master data, so nothing changes
 * behind their back; not when they changed it themself. The title names only
 * what kind of data changed, never a value.
 */
export async function tellPerson(ctx: Ctx, employee: string, kind: ChangeKind, key: string): Promise<void> {
  const person = await ctx.db.collection('employees').get(employee)
  if (!person?.account || person.account === ctx.user.id) return
  const t = TEXT[kind]
  // A notice that cannot be sent must not undo the change it reports.
  await ctx
    .notify({
      to: [person.account],
      record: { collection: 'employees', id: person.id },
      title: t.en,
      translations: { de: { title: t.de }, pl: { title: t.pl }, nb: { title: t.nb } },
      path: `/people/${person.id}`,
      key,
      group: `person:${person.id}`,
      quiet: true,
    })
    .catch(() => undefined)
}
