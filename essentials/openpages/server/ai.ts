import { OpenBaseError } from '@openbase/app-sdk/server'
import { AI_MODEL } from '../openbase.app'
import { refused, type Ctx, type PageState } from './engine'

export const AI_MODES = ['continue', 'summarize', 'improve', 'translate', 'ask', 'proofread', 'explain', 'reformat', 'edit', 'shorter', 'longer', 'simplify', 'tone', 'actionItems', 'takeaways', 'table', 'themes'] as const
export const AI_TONES = ['professional', 'casual', 'straightforward', 'confident', 'friendly'] as const
const ON_TEXT: readonly AiMode[] = ['improve', 'translate', 'proofread', 'explain', 'reformat', 'edit', 'shorter', 'longer', 'simplify', 'tone', 'actionItems', 'takeaways', 'table', 'themes']
export type AiMode = (typeof AI_MODES)[number]
export type AiTone = (typeof AI_TONES)[number]

const PAGE_MAX = 24_000
const SELECTION_MAX = 8_000
const ANSWER_MAX = 12_000
const CALLS_PER_HOUR = 30
const HOUR_MS = 3_600_000

const TASKS: Record<AiMode, string> = {
  continue: 'Continue the text where it stops, in the same language, voice and format. Answer only with the new text.',
  summarize: 'Summarize the text in a few sentences or bullet points, in its own language. Answer only with the summary.',
  improve: 'Rewrite the text so it reads clearly and correctly, keeping its meaning, language and Markdown format. Answer only with the rewritten text.',
  translate: 'Translate the text into the language named below, keeping its Markdown format. Answer only with the translation.',
  ask: 'Answer the question about the page from what the page says. When the page does not say it, say so. Answer in the language of the question.',
  proofread: 'Correct the spelling, grammar and punctuation of the text and nothing else, keeping its words, meaning, voice, language and Markdown format. Answer only with the corrected text.',
  explain: 'Explain the text in plain words to someone who does not know its subject, in the language of the text. Answer only with the explanation.',
  reformat: 'Give the text a clear structure with headings, lists or a table where they help, keeping every fact, its language and its wording where it works. Answer only with the restructured text.',
  edit: 'Change the text as the instruction below asks, keeping its language and Markdown format unless the instruction says otherwise. Answer only with the changed text.',
  shorter: 'Rewrite the text about half as long, keeping every important fact, its language and its Markdown format. Answer only with the shorter text.',
  longer: 'Rewrite the text longer, adding detail and explanation that follow from what it says without making up facts, in its language and Markdown format. Answer only with the longer text.',
  simplify: 'Rewrite the text in simple, plain language with short sentences and everyday words, keeping its meaning, language and Markdown format. Answer only with the simpler text.',
  tone: 'Rewrite the text in the tone named below, keeping its meaning, language and Markdown format. Answer only with the rewritten text.',
  actionItems: 'List the action items in the text as a to-do list (- [ ] ...), each with who and when where the text says it, in the language of the text. Answer only with the list.',
  takeaways: 'List the key takeaways of the text as a short bullet list, in the language of the text. Answer only with the list.',
  table: 'Put the information of the text into a Markdown table with fitting columns, in the language of the text. Answer only with the table.',
  themes: 'Find the main themes of the text and list each as a bullet with one sentence on it, in the language of the text. Answer only with the list.',
}

export const plain = (text: string) =>
  text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/@\[([^\]]*)\]\(person:[^)]+\)/g, '$1')
    .replace(/\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g, (_m, slug: string, label?: string) => label || slug)

export async function spendAiCall(ctx: Ctx, person: string = ctx.user.id): Promise<void> {
  const calls = ctx.db.collection('aiCalls')
  const since = new Date(Date.now() - HOUR_MS).toISOString()
  const mine = await calls.insert({ person, at: new Date().toISOString() })
  if ((await calls.count({ person, at: { gte: since } } as never)) > CALLS_PER_HOUR) {
    await calls.delete(mine.id).catch(() => null)
    throw refused('ai_limit', `At most ${CALLS_PER_HOUR} requests to the model an hour; try again later`)
  }
  for (const old of await calls.list({ where: { person, at: { lt: since } } as never, limit: 10 })) await calls.delete(old.id).catch(() => null)
}

export async function writeWithAi(
  ctx: Ctx,
  page: PageState,
  input: { mode: AiMode; selection?: string | null; language?: string | null; question?: string | null; instruction?: string | null; tone?: AiTone | null },
): Promise<{ text: string }> {
  const selection = plain(input.selection ?? '').trim().slice(0, SELECTION_MAX)
  const whole = plain(page.body).slice(0, PAGE_MAX)
  const language = (input.language ?? '').trim().slice(0, 40)
  const question = (input.question ?? '').trim().slice(0, 1_000)
  const instruction = (input.instruction ?? '').trim().slice(0, 1_000)
  if (input.mode === 'translate' && !language) throw new OpenBaseError(422, 'invalid', 'Name the language to translate into', ['language'])
  if (input.mode === 'ask' && !question) throw new OpenBaseError(422, 'invalid', 'Ask a question', ['question'])
  if (input.mode === 'tone' && !input.tone) throw new OpenBaseError(422, 'invalid', 'Choose a tone', ['tone'])
  if (input.mode === 'edit' && !instruction) throw new OpenBaseError(422, 'invalid', 'Say what to change', ['instruction'])
  if (ON_TEXT.includes(input.mode) && !selection && !whole) throw new OpenBaseError(422, 'invalid', 'There is no text to work on', ['selection'])
  await spendAiCall(ctx)
  const text = input.mode === 'continue' || input.mode === 'ask' ? whole : selection || whole
  const prompt = [
    `Page title: ${page.title}`,
    input.mode === 'continue' && selection ? `Continue after this passage:\n${selection}` : '',
    input.mode === 'translate' ? `Language: ${language}` : '',
    input.mode === 'ask' && selection ? `About this passage or discussion:\n${selection}` : '',
    input.mode === 'ask' ? `Question: ${question}` : '',
    input.mode === 'edit' ? `Instruction: ${instruction}` : '',
    input.mode === 'tone' ? `Tone: ${input.tone}` : '',
    `Text:\n${text}`,
  ]
    .filter(Boolean)
    .join('\n\n')
  const answer = await ctx.ai.text({
    model: AI_MODEL,
    system: `You help people write pages in a team workspace. ${TASKS[input.mode]} Write Markdown: paragraphs, headings, lists, to-do lists. Never add a preface or a closing remark.`,
    prompt,
    maxTokens: 3_000,
  })
  return { text: answer.text.trim().slice(0, ANSWER_MAX) }
}
