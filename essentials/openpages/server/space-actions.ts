import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app, { SPACE_ROLES, SPACE_TYPES } from '../openbase.app'
import { notFound, pageById, type Ctx, type PageState } from './engine'
import { joinSpace, leaveSpace, membersOf, setSpaceCreation, setSpaceMember, setSpaceType, turnIntoSpace } from './spaces'

async function requirePage(ctx: Ctx, id: unknown): Promise<PageState> {
  const page = typeof id === 'string' ? await pageById(ctx, id) : null
  if (!page) throw notFound('Page')
  return page
}

const setSpaceTypeAction = defineAction(
  app,
  {
    description:
      'Sets who sees and joins a shared space, as Notion\'s teamspace access: `open` everyone in the workspace sees it and may join it, `closed` everyone sees its name and description but members join only when an owner adds them, `private` only its members see it. A closed or private space gives everyone else nothing. Workspace admins and owners of the space; the space of the workspace stays open.',
    effect: 'write',
    input: { id: f.ref('pages', { required: true }), type: f.enum(SPACE_TYPES, { required: true }) },
  },
  async (input, ctx) => setSpaceType(ctx, await requirePage(ctx, input.id), input.type),
)

const spaceMembersAction = defineAction(
  app,
  {
    description: 'The members of a shared space with their role, owners first: owners manage the space and its members, members change and share everything in it. Also its type, what everyone else may do in it, whether the person may manage it and their own role.',
    effect: 'read',
    input: { id: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => membersOf(ctx, await requirePage(ctx, input.id)),
)

const setSpaceMemberAction = defineAction(
  app,
  {
    description: 'Adds a person to a shared space as `owner` or `member`, changes their role, or removes them when `role` is left out. A space keeps at least one owner. Workspace admins and owners of the space.',
    effect: 'write',
    input: { id: f.ref('pages', { required: true }), person: f.person({ required: true }), role: f.enum(SPACE_ROLES) },
  },
  async (input, ctx) => setSpaceMember(ctx, await requirePage(ctx, input.id), input.person, input.role ?? null),
)

const joinSpaceAction = defineAction(
  app,
  {
    description: 'The person joins an open space as a member: from then on they change and share everything in it. A closed or private space takes members only when an owner adds them. Guests do not join spaces.',
    effect: 'write',
    input: { id: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => joinSpace(ctx, input.id),
)

const leaveSpaceAction = defineAction(
  app,
  {
    description: 'The person leaves a space they are a member of. Its last owner makes someone else owner first.',
    effect: 'write',
    input: { id: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => leaveSpace(ctx, input.id),
)

const setSpaceCreationAction = defineAction(
  app,
  {
    description: 'Chooses who creates spaces in the workspace: everyone (`members: true`) or only workspace admins (`members: false`, the default). Whoever creates a space is its owner. Only workspace admins.',
    effect: 'write',
    input: { members: f.boolean({ required: true }) },
  },
  async (input, ctx) => setSpaceCreation(ctx, input.members),
)

const turnIntoSpaceAction = defineAction(
  app,
  {
    description:
      'Turns a page at the top of a space into a space of its own, as Notion\'s "Turn into teamspace": the new space has its title and icon, everyone who reached the page reaches the space at the same level, the pages inside it become the pages of the space, and the person is its owner. The page itself goes along as the first page when it has text, and to the trash when it has none. Someone with full access to the page who may create spaces.',
    effect: 'write',
    input: { id: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => turnIntoSpace(ctx, await requirePage(ctx, input.id)),
)

export const spaceActions = {
  setSpaceType: setSpaceTypeAction,
  spaceMembers: spaceMembersAction,
  setSpaceMember: setSpaceMemberAction,
  joinSpace: joinSpaceAction,
  leaveSpace: leaveSpaceAction,
  setSpaceCreation: setSpaceCreationAction,
  turnIntoSpace: turnIntoSpaceAction,
}
