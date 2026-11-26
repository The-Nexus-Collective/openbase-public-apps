import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { starterById, starterLanguage, STARTERS, type Starter } from '../shared/starter-templates'
import { archivePage, editPage, notFound, pageById, type Ctx } from './engine'
import { fillPlain, fillTitle, variablesFor } from './templates'
import { newPage } from './tree'

async function makeStarter(ctx: Ctx, starter: Starter, parent: string, language: string | null | undefined, today: string | null | undefined): Promise<{ id: string; title: string }> {
  const lang = starterLanguage(language)
  const vars = await variablesFor(ctx, today)
  const blank = await newPage(ctx, { parent, title: fillTitle(starter.title[lang], vars) })
  try {
    const page = await editPage(ctx, blank, { body: fillPlain(starter.body[lang], vars) })
    await ctx.db.collection('pages').update(page.id, { icon: starter.icon })
    return { id: page.id, title: page.title }
  } catch (err) {
    const left = await pageById(ctx, blank.id)
    if (left?.status === 'active') await archivePage(ctx, left).catch(() => null)
    throw err
  }
}

const fromStarterAction = defineAction(
  app,
  {
    description:
      'Makes a new page inside `parent` from one of the starter templates OpenPages ships (meeting notes, a 1:1, a project brief, a team home, a retrospective, a weekly plan), written in `language` (en, de, nb or pl; the person\'s language). @today becomes `today` (YYYY-MM-DD) and @me the person. The person needs to be allowed to change the place.',
    effect: 'write',
    input: { starter: f.string({ required: true, maxLength: 40 }), parent: f.ref('pages', { required: true }), language: f.string({ maxLength: 20 }), today: f.string({ maxLength: 10 }) },
  },
  async (input, ctx) => {
    const starter = starterById(input.starter)
    if (!starter) throw notFound('Template')
    return makeStarter(ctx, starter, input.parent, input.language, input.today)
  },
)

const addStartersAction = defineAction(
  app,
  {
    description: 'Puts the starter pages for a new workspace inside `parent`: a team home, meeting notes and a project brief, written in `language` (the person\'s language), to change or delete. The person needs to be allowed to change the place.',
    effect: 'write',
    input: { parent: f.ref('pages', { required: true }), language: f.string({ maxLength: 20 }), today: f.string({ maxLength: 10 }) },
  },
  async (input, ctx) => ({ pages: await addWelcome(ctx, input.parent, input.language, input.today) }),
)

export function welcomePlace(entered: { company: string | null; fresh: boolean }, language: string | null | undefined): string | null {
  return entered.fresh && entered.company && language ? entered.company : null
}

export async function addWelcome(ctx: Ctx, parent: string, language: string | null | undefined, today: string | null | undefined): Promise<{ id: string; title: string }[]> {
  const made: { id: string; title: string }[] = []
  for (const starter of STARTERS.filter((s) => s.welcome)) made.push(await makeStarter(ctx, starter, parent, language, today))
  return made
}

export const starterActions = {
  fromStarter: fromStarterAction,
  addStarters: addStartersAction,
}
