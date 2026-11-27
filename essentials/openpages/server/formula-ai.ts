import { defineAction, OpenBaseError } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app, { AI_MODEL, type DatabaseSchema } from '../openbase.app'
import { formulaWords } from '../shared/formula-words'
import { refused, type Ctx } from './engine'
import { changeableDatabase } from './database'
import { checkFormula } from './computed'
import { FORMULA_FUNCTIONS, FORMULA_MAX, FormulaError } from './formula'
import { spendAiCall } from './ai'

const REQUEST_MAX = 1_000
const EXPLANATION_MAX = 4_000
export const FORMULA_AI_MODES = ['write', 'explain'] as const

const words = formulaWords.en

function language(schema: DatabaseSchema, self: string | null): string {
  const props = schema.properties.filter((p) => p.id !== self).map((p) => `- prop("${p.name}"): ${p.type}`)
  const fns = FORMULA_FUNCTIONS.map((fn) => {
    const known = words.formulaFunctions[fn.name]
    const takes = fn.min === fn.max ? `${fn.min}` : `${fn.min} to ${fn.max}`
    return `- ${fn.name}() takes ${takes} values${known ? `. ${known.about} Example: ${known.example}` : ''}`
  })
  const builtins = Object.entries(words.formulaBuiltins).map(([name, b]) => `- ${name}: ${b.about} Example: ${b.example}`)
  return [`Properties of the row:\n- prop("Title"): text\n${props.join('\n')}`, `Functions:\n${fns.join('\n')}`, `Operators and values:\n${builtins.join('\n')}`, 'Texts are written in double quotes. A property is read only with prop("Name"). Use no other functions, operators or names.'].join('\n\n')
}

const bare = (text: string) =>
  text
    .trim()
    .replace(/^```[a-z]*\s*|\s*```$/gi, '')
    .replace(/^`+|`+$/g, '')
    .replace(/^=\s*/, '')
    .trim()

export async function formulaWithAi(ctx: Ctx, input: { database: string; property?: string | null; mode: (typeof FORMULA_AI_MODES)[number]; request?: string | null; formula?: string | null; language?: string | null }): Promise<{ formula: string } | { explanation: string }> {
  const { schema } = await changeableDatabase(ctx, input.database)
  const self = schema.properties.find((p) => p.id === input.property && p.type === 'formula') ?? null
  const request = (input.request ?? '').trim().slice(0, REQUEST_MAX)
  const formula = (input.formula ?? '').trim().slice(0, FORMULA_MAX)
  if (input.mode === 'write' && !request) throw new OpenBaseError(422, 'invalid', 'Describe what the formula should work out', ['request'])
  if (input.mode === 'explain' && !formula) throw new OpenBaseError(422, 'invalid', 'There is no formula to explain', ['formula'])
  await spendAiCall(ctx)
  const grammar = language(schema, self?.id ?? null)
  if (input.mode === 'explain') {
    const lang = (input.language ?? '').trim().slice(0, 20) || 'en'
    const answer = await ctx.ai.text({
      model: AI_MODEL,
      system: `You explain formulas of a database property in a team workspace to people who do not program. Explain in plain words what the formula works out for a row, step by step when it helps, and name a mistake in it when there is one. Answer in the language with the code "${lang}", in a few sentences, without a preface.\n\n${grammar}`,
      prompt: `Formula:\n${formula}`,
      maxTokens: 800,
    })
    return { explanation: answer.text.trim().slice(0, EXPLANATION_MAX) }
  }
  const answer = await ctx.ai.text({
    model: AI_MODEL,
    system: `You write formulas for a database property in a team workspace. Answer only with one formula in this language, without quotes around it, code fences or explanation.\n\n${grammar}`,
    prompt: `${formula ? `The formula now:\n${formula}\n\n` : ''}What the formula should work out:\n${request}`,
    maxTokens: 600,
  })
  const written = bare(answer.text)
  try {
    return { formula: checkFormula(schema, self ?? { id: '', name: '' }, written) }
  } catch (err) {
    if (err instanceof FormulaError) throw refused('ai_unclear', 'The model gave no working formula; describe it in other words')
    throw err
  }
}

const formulaWithAiAction = defineAction(
  app,
  {
    description: 'Asks the model about a formula of a database ("Ask AI" in the formula editor): `write` gives a formula that works out what `request` describes, from the database\'s properties and the formula functions, checked as a saved formula is before it is offered; `explain` says in plain words, in `language`, what `formula` does. Nothing is saved: the person puts the formula into the editor and saves it. Counts towards the person\'s hourly limit of requests to the model; only someone who may change the database asks.',
    effect: 'write',
    input: {
      database: f.ref('pages', { required: true }),
      property: f.string({ maxLength: 20 }),
      mode: f.enum(FORMULA_AI_MODES, { required: true }),
      request: f.string({ maxLength: REQUEST_MAX }),
      formula: f.text({ maxLength: FORMULA_MAX }),
      language: f.string({ maxLength: 20 }),
    },
  },
  async (input, ctx) => formulaWithAi(ctx, input),
)

export const formulaAiActions = { formulaWithAi: formulaWithAiAction }
