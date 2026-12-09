import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { inEveryLanguage, strings, type Localized } from '../shared/strings'
import { periodVars } from './absences'
import { getEmployment } from './hr'
import { conflict, forbidden, notFound, type Ctx } from './model'
import { healthPeople } from './scopes'
import { dayOf } from './zones'

/** HR (leave, health) of the person's legal entity hears that a sick note came in; the title names the person, never the sickness. */
async function tellHealth(ctx: Ctx, certificate: string, legalEntity: string | null, vars: Readonly<Record<string, Localized>>): Promise<void> {
  const to = await healthPeople(ctx, legalEntity)
  if (!to.length) return
  const { [strings.source]: title = '', ...others } = inEveryLanguage('notifyCertificateSent', vars)
  await ctx.notify({
    to,
    record: { collection: 'certificates', id: certificate },
    title,
    translations: Object.fromEntries(Object.entries(others).map(([language, text]) => [language, { title: text }])),
    path: '/hr',
    key: `certificate-sent:${certificate}`,
    group: 'certificates',
  })
}

export const sendCertificate = defineAction(
  app,
  {
    title: 'Send sick note',
    description:
      'The person sends the sick note of their own sick period (L10): a photo or PDF, uploaded first for certificates.file. HR (leave, health) is told and marks it received with `markCertificate`. Only the person; others never see the file, HR (leave, health) excepted.',
    effect: 'write',
    api: true,
    input: {
      absence: f.string({ required: true, maxLength: 60, label: 'Sick period' }),
      file: f.file({ required: true, label: 'File', accept: ['application/pdf', 'image/jpeg', 'image/png'], maxSizeMb: 10 }),
    },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const sick = await ctx.db.collection('absences').get(input.absence)
    if (!sick) throw notFound('Sick period')
    if (sick.person !== ctx.user.id) throw forbidden('Only the person sends their own sick note; HR (leave, health) marks it with markCertificate')
    const certificates = ctx.db.collection('certificates')
    const [row] = await certificates.list({ where: { absence: sick.id }, limit: 1 })
    if (!row) throw conflict('HR Leave is still recording this sick period: try again in a minute')
    // The day it was sent is a stamp: when HR Core does not answer, the company's day stands in.
    const employment = await getEmployment(ctx, sick.employment).catch(() => null)
    const sentOn = await dayOf(ctx, employment)
    const saved = await certificates.update(row.id, { file: input.file, sentOn })
    await tellHealth(ctx, saved.id, employment?.legalEntity ?? null, { name: (await ctx.people.get(sick.person))?.name ?? '', ...periodVars(sick) })
    return { id: saved.id }
  },
)
