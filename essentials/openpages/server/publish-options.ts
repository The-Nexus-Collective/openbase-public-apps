import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app, { type SiteLink } from '../openbase.app'
import { notFound, pageById, type Ctx, type PageState } from './engine'
import { publishOptions, setPublishOptions } from './publish'
import { setSiteNav } from './site'

async function requirePage(ctx: Ctx, id: unknown): Promise<PageState> {
  const page = typeof id === 'string' ? await pageById(ctx, id) : null
  if (!page) throw notFound('Page')
  return page
}

const publishOptionsAction = defineAction(
  app,
  {
    description: 'How a page on the web is shown: its address slug and whether the publisher chose it, its title and description for search engines and link previews, the picture link previews show (by its file id, one of `pictures`, the pictures on the page) and, on a database, which of its formula and rollup properties (`properties`) are on the web (`computed`).',
    effect: 'read',
    input: { page: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => publishOptions(ctx, await requirePage(ctx, input.page)),
)

const setPublishOptionsAction = defineAction(
  app,
  {
    description:
      'Changes how a page on the web is shown, as Notion\'s site settings; each value left out stays. `slug` a new address (lowercase letters, digits and hyphens) kept when the page is published again; links to the old address stop working. `seoTitle` and `seoDescription` what search engines and link previews show in place of the title and the first words (empty: those). `image` the file id of a picture on the page link previews show (empty: none). `computed` the formula and rollup properties of a database to put on the web. Whoever may publish the page.',
    effect: 'write',
    input: {
      page: f.ref('pages', { required: true }),
      slug: f.string({ maxLength: 80 }),
      seoTitle: f.string({ maxLength: 300 }),
      seoDescription: f.string({ maxLength: 300 }),
      image: f.string({ maxLength: 64 }),
      computed: f.json<string[]>({ description: 'Property ids of formula and rollup properties' }),
    },
  },
  async (input, ctx) =>
    setPublishOptions(ctx, await requirePage(ctx, input.page), {
      ...(input.slug != null ? { slug: input.slug } : {}),
      ...(input.seoTitle !== undefined ? { seoTitle: input.seoTitle } : {}),
      ...(input.seoDescription !== undefined ? { seoDescription: input.seoDescription } : {}),
      ...(input.image !== undefined ? { image: input.image } : {}),
      ...(input.computed !== undefined ? { computed: Array.isArray(input.computed) ? input.computed.filter((id): id is string => typeof id === 'string') : null } : {}),
    }),
)

const setSiteNavAction = defineAction(
  app,
  {
    description: 'Sets the navigation links at the top of every published page: up to eight, each a `label` and a `url`, an https address or a published page as /p/<slug>; an empty list takes them away. Only workspace admins.',
    effect: 'write',
    input: { nav: f.json<SiteLink[]>({ required: true, description: 'The links in order: { label, url }' }) },
  },
  async (input, ctx) => setSiteNav(ctx, input.nav),
)

export const publishOptionActions = {
  publishOptions: publishOptionsAction,
  setPublishOptions: setPublishOptionsAction,
  setSiteNav: setSiteNavAction,
}
