import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { VIEW_ENTITIES } from '../shared/constants'
import { isDate } from '../shared/dates'
import { cleanText } from '../shared/normalize'
import {
  conflict,
  forbidden,
  invalid,
  isAdmin,
  listAll,
  notFound,
  readerGrant,
  requireAdmin,
  requireEditor,
  resolveMergedOrganization,
  resolveMergedPerson,
  stampReaderApps,
  unionAppIds,
  type Ctx,
} from './model'

export const saveNote = defineAction(
  app,
  {
    title: 'Save note',
    description: 'Creates or updates a note attached to at least one person, organization or deal.',
    effect: 'write',
    api: true,
    input: {
      id: f.ref('notes', { label: 'Note ID' }),
      body: f.text({ required: true, maxLength: 10_000, label: 'Note' }),
      person: f.ref('people', { label: 'Person' }),
      organization: f.ref('organizations', { label: 'Organization' }),
      deal: f.ref('deals', { label: 'Deal' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    const body = cleanText(input.body)
    if (!body) throw invalid('Note body is required', ['body: required'])

    if (input.id) {
      const existing = await ctx.db.collection('notes').get(input.id)
      if (!existing) throw notFound('Note')
      return ctx.db.collection('notes').update(existing.id, { body })
    }

    if (!input.person && !input.organization && !input.deal) {
      throw invalid('Attach a note to at least one of person, organization or deal')
    }
    const person = input.person ? await resolveMergedPerson(ctx, input.person) : null
    if (person?.state === 'erased') throw conflict('Cannot add a note to an erased person')
    const organization = input.organization ? await resolveMergedOrganization(ctx, input.organization) : null
    const deal = input.deal ? await ctx.db.collection('deals').get(input.deal) : null
    if (input.deal && !deal) throw notFound('Deal')

    return ctx.db.collection('notes').insert({
      body,
      person: person?.id ?? null,
      organization: organization?.id ?? null,
      deal: deal?.id ?? null,
      author: ctx.user.id,
    })
  },
)

export const deleteNote = defineAction(
  app,
  {
    title: 'Delete note',
    description: 'Deletes a note.',
    effect: 'write',
    api: true,
    input: {
      note: f.ref('notes', { required: true, label: 'Note' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    const existing = await ctx.db.collection('notes').get(input.note)
    if (!existing) throw notFound('Note')
    await ctx.db.collection('notes').delete(existing.id)
    return { deleted: true, id: existing.id }
  },
)

export const saveTask = defineAction(
  app,
  {
    title: 'Save task',
    description: 'Creates or updates a CRM follow-up task linked to a person, organization or deal.',
    effect: 'write',
    api: true,
    input: {
      id: f.ref('tasks', { label: 'Task ID' }),
      title: f.string({ required: true, maxLength: 200, label: 'Title' }),
      notes: f.text({ maxLength: 4_000, label: 'Notes' }),
      dueDate: f.date({ label: 'Due date' }),
      assignee: f.person({ label: 'Assignee' }),
      person: f.ref('people', { label: 'Person' }),
      organization: f.ref('organizations', { label: 'Organization' }),
      deal: f.ref('deals', { label: 'Deal' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    const title = cleanText(input.title)
    if (!title) throw invalid('Task title is required', ['title: required'])
    if (input.dueDate && !isDate(input.dueDate)) throw invalid('Invalid dueDate', ['dueDate: YYYY-MM-DD'])

    const person = input.person ? await resolveMergedPerson(ctx, input.person) : null
    if (person?.state === 'erased') throw conflict('Cannot link a task to an erased person')
    const organization = input.organization ? await resolveMergedOrganization(ctx, input.organization) : null
    const deal = input.deal ? await ctx.db.collection('deals').get(input.deal) : null
    if (input.deal && !deal) throw notFound('Deal')

    if (input.id) {
      const existing = await ctx.db.collection('tasks').get(input.id)
      if (!existing) throw notFound('Task')
      return ctx.db.collection('tasks').update(existing.id, {
        title,
        ...(input.notes !== undefined ? { notes: cleanText(input.notes) } : {}),
        ...(input.dueDate !== undefined ? { dueDate: input.dueDate || null } : {}),
        ...(input.assignee !== undefined ? { assignee: input.assignee ?? null } : {}),
        ...(input.person !== undefined ? { person: person?.id ?? null } : {}),
        ...(input.organization !== undefined ? { organization: organization?.id ?? null } : {}),
        ...(input.deal !== undefined ? { deal: deal?.id ?? null } : {}),
      })
    }

    return ctx.db.collection('tasks').insert({
      title,
      notes: cleanText(input.notes),
      dueDate: input.dueDate ?? null,
      completed: false,
      completedAt: null,
      assignee: input.assignee ?? ctx.user.id,
      person: person?.id ?? null,
      organization: organization?.id ?? null,
      deal: deal?.id ?? null,
    })
  },
)

export const completeTask = defineAction(
  app,
  {
    title: 'Complete or reopen task',
    description: 'Marks a CRM task completed or reopens it.',
    effect: 'write',
    api: true,
    input: {
      task: f.ref('tasks', { required: true, label: 'Task' }),
      completed: f.boolean({ required: true, label: 'Completed' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    const existing = await ctx.db.collection('tasks').get(input.task)
    if (!existing) throw notFound('Task')
    const completed = Boolean(input.completed)
    return ctx.db.collection('tasks').update(existing.id, {
      completed,
      completedAt: completed ? new Date().toISOString() : null,
    })
  },
)

export const deleteTask = defineAction(
  app,
  {
    title: 'Delete task',
    description: 'Deletes a CRM task.',
    effect: 'write',
    api: true,
    input: {
      task: f.ref('tasks', { required: true, label: 'Task' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    const existing = await ctx.db.collection('tasks').get(input.task)
    if (!existing) throw notFound('Task')
    await ctx.db.collection('tasks').delete(existing.id)
    return { deleted: true, id: existing.id }
  },
)

export const saveView = defineAction(
  app,
  {
    title: 'Save view',
    description: 'Saves a personal view of organizations, people, deals or tasks; only CRM admins may share a view with everyone or set it as default.',
    effect: 'write',
    api: true,
    input: {
      id: f.ref('views', { label: 'View ID' }),
      name: f.string({ required: true, maxLength: 100, label: 'Name' }),
      entity: f.enum(VIEW_ENTITIES, { required: true, label: 'Entity' }),
      shared: f.boolean({ label: 'Shared with everyone' }),
      isDefault: f.boolean({ label: 'Default view' }),
      state: f.json<Record<string, unknown>>({ label: 'View configuration', description: 'JSON object storing filters, sort, grouping and visible columns, e.g. {"sort":"name","columns":["name","state"]}.' }),
    },
  },
  async (input, ctx) => {
    if (ctx.user.app || ctx.user.role === 'guest') throw forbidden('Only workspace members may save views')
    const name = cleanText(input.name)
    if (!name) throw invalid('View name is required', ['name: required'])
    const admin = await isAdmin(ctx)
    const shared = Boolean(input.shared)
    const isDefault = Boolean(input.isDefault)
    if ((shared || isDefault) && !admin) {
      throw forbidden('Only CRM admins may share views or set a default view')
    }

    if (isDefault) {
      const existingViews = await listAll(ctx, 'views', { entity: input.entity })
      for (const v of existingViews) {
        if (v.id !== input.id && v.isDefault) {
          await ctx.db.collection('views').update(v.id, { isDefault: false })
        }
      }
    }

    if (input.id) {
      const existing = await ctx.db.collection('views').get(input.id)
      if (!existing) throw notFound('View')
      if (!admin && existing.owner !== ctx.user.id) {
        throw forbidden('Only the view owner or a CRM admin may update this view')
      }
      return ctx.db.collection('views').update(existing.id, {
        name,
        entity: input.entity,
        shared,
        isDefault,
        ...(input.state !== undefined ? { state: input.state } : {}),
      })
    }

    return ctx.db.collection('views').insert({
      name,
      entity: input.entity,
      owner: ctx.user.id,
      shared,
      isDefault,
      state: input.state ?? {},
    })
  },
)

export const deleteView = defineAction(
  app,
  {
    title: 'Delete saved view',
    description: 'Deletes a saved view (owner or CRM admin).',
    effect: 'write',
    api: true,
    input: {
      view: f.ref('views', { required: true, label: 'View' }),
    },
  },
  async (input, ctx) => {
    if (ctx.user.app || ctx.user.role === 'guest') throw forbidden('Only workspace members may delete views')
    const existing = await ctx.db.collection('views').get(input.view)
    if (!existing) throw notFound('View')
    if (existing.owner !== ctx.user.id && !(await isAdmin(ctx))) {
      throw forbidden('Only the view owner or a CRM admin may delete this view')
    }
    await ctx.db.collection('views').delete(existing.id)
    return { deleted: true, id: existing.id }
  },
)

export async function saveReaderGrantsCore(
  ctx: Ctx,
  input: { readers?: readonly string[] | null; callers?: readonly string[] | null },
): Promise<{ readers: string[]; callers: string[]; apps: string[]; stamped: number }> {
  const current = await readerGrant(ctx)
  const readers = input.readers !== undefined ? [...new Set(input.readers ?? [])].sort() : current.readers
  const callers = input.callers !== undefined ? [...new Set(input.callers ?? [])].sort() : current.callers
  const apps = unionAppIds(readers, callers)

  if (current.id) {
    await ctx.db.collection('readerGrants').update(current.id, { readers, callers, apps })
  } else {
    await ctx.db.collection('readerGrants').insert({ readers, callers, apps })
  }

  // Always restamp so retries resume cleanly after a partial failure; stampReaderApps only writes mismatched records.
  const stamped = await stampReaderApps(ctx, readers)
  return { readers, callers, apps, stamped }
}

export const saveReaderGrants = defineAction(
  app,
  {
    title: 'Save app access grants',
    description:
      'Sets which companion apps may read OpenCRM records as themselves (`readers`, copied onto records as `readerApps`) and which may call OpenCRM contract write actions (`callers`). Admin only.',
    effect: 'write',
    api: true,
    input: {
      readers: f.apps({ label: 'Reader apps' }),
      callers: f.apps({ label: 'Caller apps' }),
    },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    return saveReaderGrantsCore(ctx, input)
  },
)

export const appAccessChoices = defineAction(
  app,
  {
    title: 'List app access choices',
    description: 'Lists other apps running in the workspace alongside current OpenCRM reader and caller grants (admin only).',
    effect: 'read',
    api: true,
    input: {},
  },
  async (_input, ctx) => {
    await requireAdmin(ctx)
    const [apps, grant] = await Promise.all([ctx.apps.list(), readerGrant(ctx)])
    return {
      apps,
      readers: grant.readers,
      callers: grant.callers,
    }
  },
)
