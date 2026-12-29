import { OpenBaseError } from '@openbase/app-sdk/server'
import { IMAGE_MODELS, TEXT_MODELS } from '../openbase.app'
import { imageAspect } from '../shared/catalog'
import { cardContext, type ArtworkRecord, type Ctx } from './model'
import { areaPrompt, artworkPrompt, BRIEF_SCHEMA, BRIEF_SYSTEM, briefInput, readBrief, revisionPrompt, surroundingsPrompt, type Brief } from './prompts'

function failure(err: unknown): string {
  if (err instanceof OpenBaseError && err.code === 'limit') return 'limit: the AI budget of this app is used up for this month'
  if (err instanceof OpenBaseError) return `${err.code}: ${err.message}`.slice(0, 300)
  return 'The model could not make the picture; try again'
}

/** Another model may still paint; a used-up budget or a refusal of the app holds for every model. */
const worthAnother = (err: unknown) => !(err instanceof OpenBaseError && (err.code === 'limit' || err.code === 'forbidden'))

async function paint(ctx: Ctx, input: { prompt: string; format: Parameters<typeof imageAspect>[0]; references: string[]; field: 'image' | 'raw' }) {
  let last: unknown = null
  for (const model of IMAGE_MODELS) {
    try {
      return await ctx.ai.image({
        model: model.id,
        prompt: input.prompt,
        aspectRatio: imageAspect(input.format, model.aspects),
        ...(input.references.length ? { references: input.references } : {}),
        into: { collection: 'artworks', field: input.field },
      })
    } catch (err) {
      last = err
      if (!worthAnother(err)) break
    }
  }
  throw last
}

/**
 * Paints a version that waits in `working`. An illustration is planned by a
 * text model first; a change sends the version it changes (and for an area
 * the tinted guide); photo-card surroundings send the layout of the frames.
 * An area change ends in `compose`: the editor sets the painted area into the
 * version it changes, so nothing outside the area moves.
 */
export async function drawArtwork(ctx: Ctx, artworkId: string): Promise<void> {
  const artworks = ctx.db.collection('artworks')
  const art = await artworks.get(artworkId)
  if (!art || art.status !== 'working') return
  const card = await ctx.db.collection('cards').get(art.card)
  if (!card) {
    await artworks.update(art.id, { status: 'failed', error: 'The card is gone' })
    return
  }
  try {
    const context = await cardContext(ctx, card)
    const refs = context.references.map((r) => r.file)
    let costCents = 0
    let brief: Brief | null = null
    let prompt: string
    let references: string[] = []
    if (art.source === 'revised' || art.source === 'area') {
      const base = art.basedOn ? await artworks.get(art.basedOn) : null
      if (!base?.image) throw new OpenBaseError(409, 'no_base', 'The version to change has no picture')
      if (art.source === 'area') {
        if (!art.guide || !art.area) throw new OpenBaseError(409, 'no_area', 'The area to change is missing')
        references = [base.image.id, art.guide.id, ...refs]
        prompt = areaPrompt(context, art.instruction ?? '', art.area)
      } else {
        references = [base.image.id, ...refs]
        prompt = revisionPrompt(context, art.instruction ?? '')
      }
    } else if (art.source === 'surroundings') {
      if (!art.guide) throw new OpenBaseError(409, 'no_guide', 'The layout of the frames is missing')
      references = [art.guide.id]
      prompt = surroundingsPrompt(context)
    } else {
      const planned = await ctx.ai.text({ model: [...TEXT_MODELS], system: BRIEF_SYSTEM, prompt: briefInput(context), output: { schema: BRIEF_SCHEMA }, maxTokens: 1500 })
      costCents += planned.costCents
      brief = readBrief(planned.json)
      prompt = artworkPrompt(context, brief)
      references = refs
    }
    const field = art.source === 'area' ? 'raw' : 'image'
    const out = await paint(ctx, { prompt, format: card.format, references, field })
    costCents += out.costCents
    const image = out.files[0]
    if (!image) throw new OpenBaseError(502, 'no_image', 'The model returned no picture')
    const meta = { model: out.model, costCents, ...(brief ? { concept: brief.concept } : {}) }
    if (art.source === 'area') {
      await artworks.update(art.id, { status: 'compose', raw: image, ...meta })
      return
    }
    await artworks.update(art.id, { status: 'ready', image, ...meta })
    await showIfNewest(ctx, art)
  } catch (err) {
    await artworks.update(art.id, { status: 'failed', error: failure(err) })
  }
}

/** The card shows a finished version unless a newer one finished first. */
export async function showIfNewest(ctx: Ctx, art: ArtworkRecord): Promise<void> {
  const card = await ctx.db.collection('cards').get(art.card)
  if (!card) return
  const shown = card.artwork ? await ctx.db.collection('artworks').get(card.artwork) : null
  if (shown && shown.number > art.number && shown.status === 'ready') return
  await ctx.db.collection('cards').update(card.id, { artwork: art.id })
}
