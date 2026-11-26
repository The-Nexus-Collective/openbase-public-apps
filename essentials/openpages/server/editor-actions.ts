import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { pressBlockButton } from './button-block'
import { databaseToTable } from './database-table'
import { republishSoon } from './publish'

const pressBlockButtonAction = defineAction(
  app,
  {
    description:
      'Presses a button block of a page as the person and runs its steps in order, as a button property does: { kind: "addRow", database, title, values } | { kind: "editRows", database, filters, values } | { kind: "icon", icon } (this page\'s icon) | { kind: "notify", people, message } | { kind: "mail", to, subject, message }. Variables { name, kind: ask, today, me or title (the page\'s) } are written {{name}}; asked ones come in `answers`. With `confirm` it runs only with `confirmed`. Inserting blocks and opening a page or link happen in the editor. `press` names the press so a retry notifies once.',
    effect: 'write',
    input: {
      page: f.ref('pages', { required: true }),
      block: f.string({ required: true, maxLength: 64 }),
      label: f.string({ maxLength: 100 }),
      steps: f.json<unknown[]>({ description: 'Up to 10 steps, as the steps of a button property.' }),
      variables: f.json<unknown[]>({ description: 'Up to 10 variables { name, kind }.' }),
      confirm: f.string({ maxLength: 300 }),
      confirmed: f.boolean(),
      answers: f.json<Record<string, unknown>>(),
      today: f.string({ maxLength: 10 }),
      press: f.string({ maxLength: 64 }),
    },
  },
  async (input, ctx) => {
    const done = await pressBlockButton(ctx, {
      page: input.page,
      block: input.block,
      label: input.label ?? null,
      steps: input.steps ?? null,
      variables: input.variables ?? null,
      confirm: input.confirm ?? null,
      confirmed: input.confirmed === true,
      answers: input.answers ?? null,
      today: input.today ?? null,
      press: input.press ?? null,
    })
    for (const database of done.touched) await republishSoon(ctx, database)
    return done
  },
)

const databaseToTableAction = defineAction(
  app,
  {
    description: 'Turns an inline database into a simple table, as Notion\'s Turn into Simple table: answers its rows as text in the columns of its first view (`columns`, the first named `name`, then `rows`) and moves the database to the trash, so no page of it stays behind; the editor puts the table in its place. Up to 200 rows. Only someone who may change the database does.',
    effect: 'write',
    input: { database: f.ref('pages', { required: true }), name: f.string({ required: true, maxLength: 100, description: 'The heading of the title column, in the person\'s language.' }) },
  },
  async (input, ctx) => databaseToTable(ctx, { database: input.database, name: input.name.trim().slice(0, 100) || 'Name' }),
)

export const editorActions = {
  pressBlockButton: pressBlockButtonAction,
  databaseToTable: databaseToTableAction,
}
