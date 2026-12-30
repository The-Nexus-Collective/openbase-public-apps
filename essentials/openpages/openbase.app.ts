import { defineApp, defineCollection, f, type FieldPolicies } from '@openbase/app-sdk'
import { EMBED_FRAMES } from './shared/blocks/embeds'
import { MOST_SHORTCUTS } from './shared/shortcuts'
import type { Block, Inline } from './shared/blocks/types'

export type BlockChange = { kind: 'move'; after: string | null; before: string | null; parent: string | null } | { kind: 'turn'; type: string; props: Record<string, unknown> } | { kind: 'add'; after: string; block: Block } | { kind: 'remove' }
export type BlockText = { inline: Inline[]; after?: string | null; change?: BlockChange }

export const PAGE_FILE_MB = 1024
export const REVISION_KINDS = ['create', 'manual_edit', 'retract'] as const
export const REVISION_ACTORS = ['user', 'system'] as const
export const PAGE_KINDS = ['page', 'space', 'database', 'row'] as const
export const PAGE_FONTS = ['default', 'serif', 'mono'] as const
export type PageFont = (typeof PAGE_FONTS)[number]
export const PAGE_SHOWS = ['expanded', 'popover', 'off'] as const
export type PageShow = (typeof PAGE_SHOWS)[number]
export const STORED_TYPES = ['text', 'number', 'date', 'select', 'multi', 'checkbox', 'url', 'person', 'relation', 'email', 'phone', 'place', 'status'] as const
export const TEXTLIKE_TYPES = ['text', 'email', 'phone', 'place'] as const
export const CONVERTIBLE_TYPES = ['text', 'number', 'date', 'select', 'multi', 'checkbox', 'url', 'email', 'phone', 'place', 'status', 'person', 'relation'] as const
export const STATUS_GROUPS = ['todo', 'progress', 'done'] as const
export const COMPUTED_TYPES = ['formula', 'rollup', 'created', 'createdBy', 'edited', 'editedBy'] as const
export const UNSLOTTED_TYPES = ['files', 'uniqueId', 'button', 'verification'] as const
export const PROPERTY_TYPES = [...STORED_TYPES, ...UNSLOTTED_TYPES, ...COMPUTED_TYPES] as const
export const ROLLUP_AGGREGATES = ['count', 'countValues', 'countUnique', 'countEmpty', 'countNotEmpty', 'percentEmpty', 'percentNotEmpty', 'sum', 'average', 'median', 'min', 'max', 'range', 'earliest', 'latest', 'dateRange', 'checked', 'unchecked', 'percentChecked', 'percentUnchecked', 'original', 'unique'] as const
export const VIEW_TYPES = ['table', 'board', 'list', 'gallery', 'calendar', 'timeline', 'chart', 'form', 'feed', 'dashboard'] as const
export const CHART_KINDS = ['column', 'bar', 'line', 'donut', 'number'] as const
export const CHART_MEASURES = ['count', 'sum', 'average', 'median', 'min', 'max', 'range'] as const
export const CHART_HEIGHTS = ['small', 'medium', 'large'] as const
export const CHART_STEPS = ['day', 'week', 'month', 'year'] as const
export const CHART_ORDERS = ['property', 'asc', 'desc'] as const
export const CHART_PALETTES = ['auto', 'colorful', 'gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'] as const
export const FORM_AUDIENCES = ['database', 'workspace', 'anyone'] as const
export const OPEN_IN = ['side', 'center', 'page'] as const
export const SLOTS = { text: 12, number: 12, date: 8, select: 12, multi: 8, checkbox: 10, url: 6, person: 4, relation: 4 } as const
export const SPACE_ACCESS = ['none', 'view', 'comment', 'edit', 'full'] as const
export const SPACE_TYPES = ['open', 'closed', 'private'] as const
export const SPACE_ROLES = ['owner', 'member'] as const

export type PropertyType = (typeof PROPERTY_TYPES)[number]
export type StoredType = (typeof STORED_TYPES)[number]
export type UnslottedType = (typeof UNSLOTTED_TYPES)[number]
export type RollupAggregate = (typeof ROLLUP_AGGREGATES)[number]
export type Rollup = { relation: string; property: string; aggregate: RollupAggregate }
export type StatusGroup = (typeof STATUS_GROUPS)[number]
export type SelectChoice = { id: string; label: string; color: string | null; group?: StatusGroup }
export const NUMBER_SHOWS = ['number', 'bar', 'ring'] as const
export const DATE_FORMATS = ['full', 'short', 'mdy', 'dmy', 'ymd', 'relative'] as const
export const OPTION_SORTS = ['manual', 'alphabetical', 'reverse'] as const
export const DATE_REMINDS = ['on', 'before', 'before2', 'before7'] as const
export const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'JPY', 'CNY', 'INR', 'PLN', 'NOK', 'SEK', 'DKK', 'CZK', 'HUF', 'CAD', 'AUD', 'NZD', 'BRL', 'MXN', 'ZAR', 'KRW', 'SGD', 'HKD', 'TRY', 'UAH'] as const
export type PropertySettings = {
  decimals?: number
  commas?: boolean
  currency?: (typeof CURRENCIES)[number]
  show?: (typeof NUMBER_SHOWS)[number]
  divideBy?: number
  color?: RowColor
  optionSort?: (typeof OPTION_SORTS)[number]
  checkbox?: boolean
  defaultOption?: string
  includeTime?: boolean
  dateFormat?: (typeof DATE_FORMATS)[number]
  hour12?: boolean
  timeZone?: string
  remind?: (typeof DATE_REMINDS)[number]
  remindAt?: string
  limitOne?: boolean
  notify?: boolean
  fullUrl?: boolean
  shows?: string[]
}
export type DatabaseProperty = { id: string; name: string; type: PropertyType; slot: string; options?: SelectChoice[]; format?: 'number' | 'percent' | 'euro' | 'dollar'; relation?: string | null; pair?: string; formula?: string; rollup?: Rollup; prefix?: string; button?: ButtonSpec; ai?: AiFill; settings?: PropertySettings; unmatched?: Unmatched }
export type Unmatched = { count: number; values: string[] }
export type AiFill = { instruction: string; auto: boolean }
export type Converting = { property: string; type: PropertyType; slot: string; options: SelectChoice[]; after: string | null; seen: string[]; touched?: string; ready?: boolean; relation?: string; missed?: Unmatched }
export type Reserved = { id: string; slot: string; touched: string }
export const SUB_ITEM_DISPLAYS = ['nested', 'flat'] as const
export const DEPENDENCY_SHIFTS = ['overlap', 'none', 'keep'] as const
export const SUB_ITEM_FILTERS = ['parents', 'both', 'subs'] as const
export type SubItems = { on: boolean; property: string; display: (typeof SUB_ITEM_DISPLAYS)[number] }
export type Dependencies = { on: boolean; property: string; shift: (typeof DEPENDENCY_SHIFTS)[number]; weekends?: boolean }
export const PAGE_STRUCTURES = ['simple', 'tabbed'] as const
export type PageSection = { id: string; name: string; properties: string[] }
export type PageLayout = { top: string[]; hidden: string[]; hideEmpty: boolean; collapsed: boolean; whenEmpty: string[]; icons: boolean; sections?: PageSection[]; details?: string[]; structure?: (typeof PAGE_STRUCTURES)[number]; tabs?: string[] }
export const ROW_ACCESS_LEVELS = ['view', 'comment', 'edit', 'full'] as const
export type RowAccessRule = { property: string; level: (typeof ROW_ACCESS_LEVELS)[number] }
export type RuleGrants = Partial<Record<'viewers' | 'commenters' | 'contributors' | 'editors', string[]>>
export type DatabaseSchema = { properties: DatabaseProperty[]; sources?: string[]; rowAccess?: RowAccessRule[]; description?: string; clearing?: string[]; defaultTemplate?: string | null; converting?: Converting[]; reserved?: Reserved[]; subItems?: SubItems; dependencies?: Dependencies; pageLayout?: PageLayout }
export const FILTER_OPS = ['is', 'contains', 'empty', 'filled', 'gt', 'gte', 'lt', 'lte', 'before', 'after', 'has', 'isNot', 'group', 'notContains', 'startsWith', 'endsWith', 'hasNot', 'between', 'within'] as const
export type FilterOp = (typeof FILTER_OPS)[number]
export const FILTER_MATCHES = ['and', 'or'] as const
export type FilterMatch = (typeof FILTER_MATCHES)[number]
export const FILTER_EACH = ['any', 'every', 'none'] as const
export type ViewFilter = { property: string; op: FilterOp; value?: string | number | boolean | string[] | null; each?: (typeof FILTER_EACH)[number] }
export type FilterGroup = { match: FilterMatch; filters: ViewFilter[]; groups?: FilterGroup[] }
export type ViewSort = { property: string; direction: 'asc' | 'desc' }
export type ViewQuery = { filters: ViewFilter[]; sorts: ViewSort[]; match?: FilterMatch; groups?: FilterGroup[] }
export type ViewLayout = { order: string[]; sizes: Record<string, number> }
export const CALCULATIONS = ['countAll', 'countValues', 'countUnique', 'countEmpty', 'countNotEmpty', 'percentEmpty', 'percentNotEmpty', 'sum', 'average', 'median', 'min', 'max', 'range', 'earliest', 'latest', 'dateRange', 'checked', 'unchecked', 'percentChecked', 'percentUnchecked'] as const
export type Calculation = (typeof CALCULATIONS)[number]
export const CARD_SIZES = ['small', 'medium', 'large'] as const
export const CARD_PREVIEWS = ['cover', 'content', 'none'] as const
export const TAB_DISPLAYS = ['both', 'icon', 'text'] as const
export const TIMELINE_ZOOMS = ['hours', 'day', 'week', 'biweek', 'month', 'quarter', 'year'] as const
export const ROW_COLORS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'] as const
export type RowColor = (typeof ROW_COLORS)[number]
export type ColorRule = { color: RowColor; match: FilterMatch; filters: ViewFilter[]; groups: FilterGroup[] }
export type ViewDisplay = {
  collapsed?: string[]
  hidden?: string[]
  hideEmpty?: boolean
  calculations?: Record<string, Calculation>
  wrap?: boolean
  wrapColumns?: Record<string, boolean>
  frozen?: number
  cardSize?: (typeof CARD_SIZES)[number]
  cardPreview?: (typeof CARD_PREVIEWS)[number]
  fitImage?: boolean
  zoom?: (typeof TIMELINE_ZOOMS)[number]
  showTable?: boolean
  weekends?: boolean
  calendarView?: 'month' | 'week'
  colors?: ColorRule[]
  showTitle?: boolean
  tabs?: (typeof TAB_DISPLAYS)[number]
  showIcons?: boolean
  verticalLines?: boolean
  mixed?: boolean
  groupDate?: (typeof GROUP_DATES)[number]
  groupSort?: (typeof GROUP_SORTS)[number]
  groupStep?: number
  groupOrder?: string[]
  defaultTemplate?: string | null
  icon?: string
  subItemFilter?: (typeof SUB_ITEM_FILTERS)[number]
  cardFiles?: string
}
export const GROUP_DATES = ['relative', 'day', 'week', 'month', 'year'] as const
export const GROUP_SORTS = ['manual', 'asc', 'desc'] as const
export const AUTOMATION_MODES = ['set', 'clear', 'now', 'me', 'add', 'remove', 'formula', 'copy'] as const
export type AutomationValue = { property: string; mode: (typeof AUTOMATION_MODES)[number]; value?: ViewFilter['value']; end?: string | null }
export type Repeat = { every?: number; from?: string; until?: string }
export type AutomationTrigger =
  | { kind: 'added' }
  | { kind: 'edited'; property: string | null; value?: ViewFilter['value'] }
  | ({ kind: 'daily'; at: string } & Repeat)
  | ({ kind: 'weekly'; at: string; weekday: number } & Repeat)
  | ({ kind: 'monthly'; at: string; day: number } & Repeat)
  | ({ kind: 'yearly'; at: string; month: number; day: number } & Repeat)
  | { kind: 'pressed' }
export type AutomationStep =
  | { kind: 'edit'; values: AutomationValue[] }
  | { kind: 'addRow'; database: string; title: string; values: AutomationValue[]; template?: string }
  | { kind: 'notify'; people: string[]; property: string | null; message: string }
  | { kind: 'editRelated'; relation: string; values: AutomationValue[] }
  | { kind: 'editRows'; database: string; filters: ViewFilter[]; values: AutomationValue[] }
  | { kind: 'webhook'; url: string }
  | { kind: 'slack'; url: string; message: string }
  | MailStep
  | { kind: 'variables'; variables: AutomationVariable[] }
export type AutomationVariable = { name: string; formula: string }
export type MailStep = { kind: 'mail'; to: string[]; property: string | null; subject: string; message: string }
export const TRIGGER_MATCHES = ['any', 'all'] as const
export type AutomationRule = { trigger: AutomationTrigger; conditions: ViewFilter[]; steps: AutomationStep[]; also?: AutomationTrigger[]; match?: (typeof TRIGGER_MATCHES)[number] }
export const BUTTON_VARIABLE_KINDS = ['ask', 'today', 'me', 'title', 'property', 'formula'] as const
export type ButtonVariable = { name: string; kind: (typeof BUTTON_VARIABLE_KINDS)[number]; property?: string; formula?: string }
export type ButtonStep =
  | { kind: 'addRow'; database: string; title: string; values: AutomationValue[] }
  | { kind: 'editRows'; database: string; filters: ViewFilter[]; values: AutomationValue[] }
  | { kind: 'icon'; icon: string }
  | { kind: 'notify'; people: string[]; property: string | null; message: string }
  | MailStep
export type CellLink = { url: string; connector: string | null; name: string; kind: 'file' | 'folder'; mediaType: string | null }
export type ButtonSpec = { set?: Record<string, unknown>; url?: string; page?: string; steps?: ButtonStep[]; confirm?: string; variables?: ButtonVariable[]; automation?: string }
export type ChartKind = (typeof CHART_KINDS)[number]
export type ChartMeasure = (typeof CHART_MEASURES)[number]
export type ChartStep = (typeof CHART_STEPS)[number]
export type ChartOrder = (typeof CHART_ORDERS)[number]
export type ChartSpec = { kind: ChartKind; groupBy: string | null; step: ChartStep; measure: ChartMeasure; of: string | null; order: ChartOrder; labels: boolean; legend: boolean; hideEmpty: boolean; omitZero?: boolean; cumulative?: boolean; height?: (typeof CHART_HEIGHTS)[number]; grid?: boolean; smooth?: boolean; gradient?: boolean; xName?: string; yName?: string; stackBy?: string | null; palette?: (typeof CHART_PALETTES)[number]; byValue?: boolean }
export type DashboardTile = { id: string; view: string; database?: string; name?: string; chart: ChartSpec; width: number; height: number }
export type DashboardTiles = { list: DashboardTile[] }
export type FormAudience = (typeof FORM_AUDIENCES)[number]
export const FORM_ACCESS = ['none', 'view', 'edit'] as const
export const FORM_COPY_ISSUES = ['mail_off', 'mail_no_sender'] as const
export type FormLook = { icon?: string; submitLabel?: string; doneText?: string; anonymous?: boolean; access?: (typeof FORM_ACCESS)[number]; copy?: boolean; copyIssue?: (typeof FORM_COPY_ISSUES)[number] }
export type FormQuestion = { property: string; name: string; type: PropertyType; options?: SelectChoice[]; required: boolean; description: string; display?: 'list' | 'dropdown'; long?: boolean; max?: number; when?: { property: string; value: string }; relation?: string | null }
export type FormQuestions = { list: FormQuestion[] }

/** One page per subject. The slug is the canonical topic key: two titles with the same slug are the same page. */
export const pages = defineCollection({
  label: 'Pages', titles: { de: 'Seiten', pl: 'Strony', nb: 'Sider' },
  classification: 'internal',
  writes: 'actions',
  opens: '/pages/:id',
  links: { where: { status: 'active' } },
  access: {
    read: ['field:viewers', 'field:viewerTeams', 'field:commenters', 'field:commenterTeams', 'field:contributors', 'field:contributorTeams', 'field:editors', 'field:editorTeams', 'field:privateOf', 'members:membersView', 'members:membersComment', 'members:membersContribute', 'members:membersEdit', 'admin:adminManaged', 'rel:spaceMembers.person', 'field:adders', 'field:adderTeams', 'members:membersAdd', 'app'],
    comment: ['field:commenters', 'field:commenterTeams', 'members:membersComment'],
    write: ['field:contributors', 'field:contributorTeams', 'field:editors', 'field:editorTeams', 'field:privateOf', 'members:membersContribute', 'members:membersEdit', 'admin:adminManaged', 'rel:spaceMembers.person', 'app'],
    add: ['field:adders', 'field:adderTeams', 'members:membersAdd'],
    inherit: ['parent'],
    stopInherit: ['restricted', 'parent.ownRows'],
  },
  unique: [['slug'], ['defaultSpace']],
  trash: {},
  fields: {
    title: f.string({ required: true, maxLength: 300, search: 'semantic', label: 'Title' }),
    slug: f.string({ required: true, maxLength: 80, label: 'Slug', description: 'Lowercase letters, digits and hyphens; how other pages link here as [[slug]].' }),
    summary: f.text({ maxLength: 2_000, search: 'semantic', label: 'Summary', description: 'A short identity card: what the page is about and which facts belong on it.' }),
    body: f.text({ maxLength: 50_100, search: 'semantic', label: 'Body', description: 'What the page says, as markdown.' }),
    aliases: f.json<string[]>({ label: 'Other names' }),
    status: f.enum(['active', 'archived'], { required: true, label: 'Status' }),
    summaryBodyLength: f.number({ integer: true, min: 0, label: 'Body length when the summary was written', description: '0 when the summary is a snippet and should be rewritten on the next change.' }),
    parent: f.ref('pages', { label: 'Inside', description: 'The page or space this page sits in; whoever may read or change that one may read or change this one.' }),
    kind: f.enum(PAGE_KINDS, { label: 'Kind', description: 'A space is a top-level page that holds others; a database holds rows, pages with properties.' }),
    position: f.number({ label: 'Position', description: 'Order among the pages of the same parent, lowest first.' }),
    viewers: f.people({ label: 'People who can view' }),
    viewerTeams: f.teams({ label: 'Teams that can view' }),
    commenters: f.people({ label: 'People who can comment' }),
    commenterTeams: f.teams({ label: 'Teams that can comment' }),
    contributors: f.people({ label: 'People who can edit', description: 'They change the page and what is inside it, but do not share it.' }),
    contributorTeams: f.teams({ label: 'Teams that can edit', description: 'They change the page and what is inside it, but do not share it.' }),
    editors: f.people({ label: 'People with full access', description: 'They change and share the page and what is inside it.' }),
    editorTeams: f.teams({ label: 'Teams with full access', description: 'They change and share the page and what is inside it.' }),
    privateOf: f.people({ label: 'Private space of', description: 'Set on the one space that belongs to a single person.' }),
    membersView: f.boolean({ label: 'Everyone can view' }),
    membersComment: f.boolean({ label: 'Everyone can comment' }),
    membersContribute: f.boolean({ label: 'Everyone can edit', description: 'Everyone in the workspace changes it, but does not share it.' }),
    membersEdit: f.boolean({ label: 'Everyone has full access', description: 'Everyone in the workspace changes and shares it.', backfill: true }),
    adminManaged: f.boolean({ label: 'Admins manage it', backfill: true }),
    restricted: f.boolean({ label: 'Not inherited', description: 'True on a page that takes no access from the place it sits in: only the people, teams and settings on it reach it and the pages inside it.' }),
    defaultSpace: f.boolean({ label: 'Workspace space', description: 'True on the one space everyone in the workspace starts with; empty everywhere else.' }),
    trashRoot: f.string({ maxLength: 40, label: 'Deleted with', description: 'The page whose deletion took this one along; its own id on that page.' }),
    trashedAt: f.datetime({ label: 'Deleted at' }),
    trashedBy: f.person({ label: 'Deleted by' }),
    content: f.file({ accept: ['application/json'], maxSizeMb: 5, label: 'Content', description: 'What the page says, as blocks. The body is its text as markdown.' }),
    extractedFrom: f.string({ maxLength: 64, label: 'Body written from', description: 'The content file the body was last written from.' }),
    bodyTruncated: f.boolean({ label: 'Body is the start only', description: 'True when the content is longer than a body can hold.' }),
    icon: f.string({ maxLength: 16, label: 'Icon', description: 'An emoji shown before the title.' }),
    iconImage: f.ref('assets', { onDelete: 'nullify', label: 'Icon picture', description: 'A picture of the page shown before the title, in place of the emoji.' }),
    cover: f.ref('assets', { onDelete: 'nullify', label: 'Cover', description: 'A picture across the top of the page.' }),
    fullWidth: f.boolean({ label: 'Full width', description: 'The page uses the whole width of the window.' }),
    smallText: f.boolean({ label: 'Small text' }),
    font: f.enum(PAGE_FONTS, { label: 'Font', description: 'The typeface of the page: the default one, a serif or a monospace.' }),
    locked: f.boolean({ label: 'Locked', description: 'The page opens for reading; whoever may change it unlocks it to write.' }),
    schema: f.json<DatabaseSchema>({ label: 'Properties', description: 'On a database: its properties, each with its type and the slot of `cells` it keeps its values in.' }),
    fieldAccess: f.json<FieldPolicies>({ label: 'Property access', description: 'On a database: who may see or edit each property, by the slot of `cells` or `relationCells` it keeps its values in. Set from the property menu by people with full access.' }),
    unplaced: f.boolean({ label: 'Waits for its block', description: 'True on a page made from the sidebar inside another page until a Page block for it is in that page.' }),
    template: f.boolean({ label: 'Template', description: 'True on a page people start new pages from, or on a row new rows of its database start from; empty everywhere else.' }),
    viewHistory: f.boolean({ label: 'Show view history', description: 'False when people who may change the page chose not to keep who viewed it; kept when not set.' }),
    showBacklinks: f.enum(PAGE_SHOWS, { label: 'Backlinks', description: 'How the pages linking here show above what the page says: listed, behind a button, or not at all; behind a button when not set.' }),
    showDiscussions: f.enum(PAGE_SHOWS, { label: 'Page discussions', description: 'How the comments on the whole page show above what it says: listed, behind a button, or not at all; listed when not set.' }),
    floatingToc: f.boolean({ label: 'Floating table of contents', description: 'False when the page hides the outline of its headings at its side; unset or true shows it, as Notion does, once the page has two headings.' }),
    inlineComments: f.boolean({ label: 'Inline comments', description: 'False when the words comments are about are not highlighted in the text; highlighted when not set.' }),
    description: f.string({ maxLength: 500, label: 'Description', description: 'On a shared space: a line about what it holds, shown in the Library.' }),
    coverY: f.number({ integer: true, min: 0, max: 100, label: 'Cover position', description: 'How far down the cover picture is shown, from its top (0) to its bottom (100); the middle when not set.' }),
    wiki: f.boolean({ label: 'Wiki', description: 'True on a page turned into a wiki: the pages inside it have an owner and can be verified.' }),
    owner: f.person({ label: 'Owner', description: 'On a page inside a wiki: the person who keeps it right.' }),
    spaceType: f.enum(SPACE_TYPES, { label: 'Space type', description: 'On a shared space: open (everyone sees and joins it), closed (everyone sees it, members join by invitation) or private (only members see it). Open when everyone may do something in it, else private, when not set.' }),
    rowEditors: f.people({ label: 'People who can edit content', description: 'On a database: of the people who can edit, those who add, change and delete its rows but not its properties, views or automations.' }),
    rowEditorTeams: f.teams({ label: 'Teams that can edit content', description: 'On a database: of the teams that can edit, those that add, change and delete its rows but not its properties, views or automations.' }),
    adders: f.people({ label: 'People who can create', description: 'On a database: they open it and add rows; each row they add names them among the people who can edit it.' }),
    adderTeams: f.teams({ label: 'Teams that can create', description: 'On a database: they open it and add rows; each row they add names the person who added it among the people who can edit it.' }),
    membersAdd: f.boolean({ label: 'Everyone can create', description: 'On a database: everyone in the workspace opens it and adds rows; each row names the person who added it among the people who can edit it.' }),
    ownRows: f.boolean({ label: 'Rows only for who added them', description: 'On a database: each row reaches the people who may change the database, the person who added it and the people named on it; who may only view or create the database sees only those rows.' }),
    hideInSearch: f.boolean({ label: 'Hidden in search', description: 'People not named on the page do not find it or the pages inside it in search; they still open it when they may read it.' }),
    membersInvite: f.boolean({ label: 'Members add members', description: 'On a shared space: members may add people as members; only owners when not set.' }),
    ownersArrange: f.boolean({ label: 'Only owners edit the sidebar', description: 'On a shared space: only its owners and admins add, move or remove pages at its top level.' }),
    noPublicLinks: f.boolean({ label: 'No public pages', description: 'On a shared space: its pages are not published to the web and get no share links. On a page shared on its own, the app keeps its space\'s setting.' }),
    noGuests: f.boolean({ label: 'No guests', description: 'On a shared space: its pages are not shared with guests. On a page shared on its own, the app keeps its space\'s setting.' }),
    keptRules: f.string({ maxLength: 60, label: 'Rules kept below', description: 'On a shared space: the rules the app last put on the pages inside it that have access of their own, so it does so again only when they change.' }),
    noExport: f.boolean({ label: 'No export', description: 'On a shared space: its pages are not exported. On a page shared on its own, the app keeps its space\'s setting.' }),
    ruleGrants: f.json<RuleGrants>({ label: 'Shared by database rules', description: 'On a row: the people its database\'s access rules added to who may view, comment on, edit or fully reach it, taken off again when they leave the property.' }),
  },
})

export const spaceMembers = defineCollection({
  label: 'Space members', titles: { de: 'Mitglieder des Bereichs', pl: 'Członkowie przestrzeni', nb: 'Medlemmer av området' },
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', 'app'], write: ['owner', 'app'], inherit: ['space'] },
  unique: [['space', 'person']],
  fields: {
    space: f.ref('pages', { required: true, label: 'Space' }),
    person: f.person({ required: true, label: 'Member' }),
    role: f.enum(SPACE_ROLES, { required: true, label: 'Role', description: 'Owners manage the space and its members.' }),
  },
})

export const spaceCards = defineCollection({
  label: 'Spaces everyone sees', titles: { de: 'Bereiche, die alle sehen', pl: 'Przestrzenie widoczne dla wszystkich', nb: 'Områder alle ser' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: ['admin', 'app'], inherit: ['space'] },
  unique: [['space']],
  fields: {
    space: f.ref('pages', { required: true, label: 'Space' }),
    title: f.string({ required: true, maxLength: 300, label: 'Title' }),
    icon: f.string({ maxLength: 16, label: 'Icon' }),
    description: f.string({ maxLength: 500, label: 'Description' }),
    open: f.boolean({ label: 'Open', description: 'True when everyone in the workspace may join it; members join a closed space by invitation.' }),
  },
})

/** Every change of a page keeps the state before it, so any revision can be restored. */
export const revisions = defineCollection({
  label: 'Revisions', titles: { de: 'Revisionen', pl: 'Rewizje', nb: 'Revisjoner' },
  kind: 'journal',
  classification: 'internal',
  access: { read: ['app'], write: ['app'], inherit: ['page'] },
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    number: f.number({ required: true, integer: true, min: 0, label: 'Number' }),
    kind: f.enum(REVISION_KINDS, { required: true, label: 'Kind' }),
    actorKind: f.enum(REVISION_ACTORS, { required: true, label: 'Made by' }),
    actor: f.person({ label: 'Person' }),
    title: f.string({ required: true, maxLength: 300, label: 'Title before' }),
    summary: f.text({ maxLength: 2_000, label: 'Summary before' }),
    body: f.text({ maxLength: 50_100, label: 'Body before' }),
    contentBefore: f.string({ maxLength: 64, label: 'Content before', description: 'The content file the page held before the change.' }),
    changeSummary: f.string({ maxLength: 500, label: 'Change' }),
  },
})

/** The inline [[slug]] links of active pages, so a page finds who links to it. */
export const links = defineCollection({
  label: 'Links', titles: { de: 'Links', pl: 'Linki', nb: 'Lenker' },
  classification: 'internal',
  access: { read: ['app'], write: ['app'], inherit: ['page'] },
  unique: [['page', 'target']],
  fields: {
    page: f.ref('pages', { required: true, label: 'From page' }),
    target: f.string({ required: true, maxLength: 80, label: 'To slug' }),
  },
})

/** Files a page was brought in from. */
export const attachments = defineCollection({
  label: 'Attachments', titles: { de: 'Anhänge', pl: 'Załączniki', nb: 'Vedlegg' },
  classification: 'internal',
  access: { read: ['app'], write: ['app'], inherit: ['page'] },
  unique: [['page', 'file']],
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    file: f.string({ required: true, maxLength: 64, label: 'Drive file' }),
    name: f.string({ required: true, maxLength: 300, label: 'File name' }),
  },
})

/** Pictures and files people placed on a page; whoever reads the page reads them. */
export const assets = defineCollection({
  label: 'Page files', titles: { de: 'Dateien von Seiten', pl: 'Pliki stron', nb: 'Filer på sider' },
  classification: 'internal',
  access: { read: ['app'], write: ['app'], inherit: ['page'] },
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    file: f.file({ required: true, maxSizeMb: PAGE_FILE_MB, label: 'File', description: 'A picture or file placed on the page.' }),
  },
})

/** What people say about a page; whoever reads the page reads them, and only people who may comment on the page add them. */
export const comments = defineCollection({
  label: 'Comments', titles: { de: 'Kommentare', pl: 'Komentarze', nb: 'Kommentarer' },
  classification: 'internal',
  writes: 'actions',
  access: { owner: 'author', read: ['owner'], write: ['commenters:page'], inherit: ['page'] },
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    author: f.person({ label: 'Written by' }),
    text: f.text({ required: true, maxLength: 4_000, label: 'Text', description: 'Markdown; mentions are written as @[Name](person:id).' }),
    mentions: f.people({ label: 'Mentioned' }),
    edited: f.boolean({ label: 'Edited' }),
    block: f.string({ maxLength: 64, label: 'Block', description: 'The block of the page a thread is about; empty for a comment on the whole page.' }),
    quote: f.string({ maxLength: 300, label: 'Quoted text', description: 'The words of the block the thread was started on, as they read then.' }),
    offset: f.number({ integer: true, min: 0, label: 'Where the words start', description: 'Where the quoted words started in the block\'s text when the thread began; empty when the thread is about the whole block.' }),
    endBlock: f.string({ maxLength: 64, label: 'Last block', description: 'On a thread about words across several blocks: the block they end in; the quoted words then run from where they start to the end of the first block.' }),
    endQuote: f.string({ maxLength: 300, label: 'Quoted end', description: 'The words of the last block up to where the thread\'s words end, as they read then.' }),
    span: f.string({ maxLength: 400, label: 'Place while editing', description: 'Where the words start and end in the shared editing state, kept by the editor as long as that state lives; the words find them again after.' }),
    property: f.string({ maxLength: 64, label: 'Property', description: 'On a row of a database: the property whose value the thread is about; empty for a thread about the page or a block.' }),
    thread: f.ref('comments', { onDelete: 'nullify', label: 'Reply to', description: 'The first comment of the thread this one answers; empty on a thread\'s first comment.' }),
    resolved: f.boolean({ label: 'Resolved', description: 'On a thread\'s first comment: the thread is settled and leaves the open ones.' }),
    resolvedBy: f.person({ label: 'Resolved by' }),
    onWords: f.boolean({ label: 'Reactions on words', description: 'True on the place of emoji reactions put on words of the page rather than on a comment: its text is the first emoji, its reactions are the emoji, it takes no replies and goes when its last reaction goes.' }),
  },
})

export const suggestions = defineCollection({
  label: 'Suggestions', titles: { de: 'Vorschläge', pl: 'Sugestie', nb: 'Forslag' },
  classification: 'internal',
  writes: 'actions',
  access: { owner: 'author', read: ['owner'], write: ['commenters:page'], inherit: ['page'] },
  unique: [['page', 'block', 'author']],
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    author: f.person({ label: 'Suggested by' }),
    block: f.string({ required: true, maxLength: 64, label: 'Block', description: 'The block of the page the suggestion changes.' }),
    base: f.json<BlockText>({ label: 'Block as it was', description: 'The text of the block the suggestion was made on; an editor takes the suggestion in only while the block still reads so.' }),
    content: f.json<BlockText>({ label: 'Block as suggested', description: 'The text of the block with the suggested words and formatting marked by who suggested them.' }),
  },
})

export const reactions = defineCollection({
  label: 'Reactions', titles: { de: 'Reaktionen', pl: 'Reakcje', nb: 'Reaksjoner' },
  classification: 'internal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner'], write: ['commenters:page'], inherit: ['page'] },
  unique: [['comment', 'person', 'emoji']],
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    comment: f.ref('comments', { required: true, label: 'Comment' }),
    person: f.person({ required: true, label: 'Reacted by' }),
    emoji: f.string({ required: true, maxLength: 32, label: 'Emoji' }),
  },
})

/** The pages a person keeps at hand; only that person sees them. */
export const favorites = defineCollection({
  label: 'Favourites', titles: { de: 'Favoriten', pl: 'Ulubione', nb: 'Favoritter' },
  classification: 'internal',
  access: { owner: 'person', read: ['owner', 'app'], write: ['owner', 'app'] },
  unique: [['person', 'page']],
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    person: f.person({ required: true, label: 'Person' }),
    position: f.number({ label: 'Position', description: 'Order among the favourites, lowest first.' }),
  },
})

/** When a person last opened a page, for their recent pages; only that person sees them. */
export const visits = defineCollection({
  label: 'Recent pages', titles: { de: 'Zuletzt besuchte Seiten', pl: 'Ostatnie strony', nb: 'Nylige sider' },
  classification: 'internal',
  access: { owner: 'person', read: ['owner', 'app'], write: ['owner', 'app'] },
  unique: [['person', 'page']],
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    person: f.person({ required: true, label: 'Person' }),
    at: f.datetime({ required: true, label: 'Opened at' }),
  },
})


/** The pages a person follows: told, quietly, when someone else comments on them or changes them. Only that person sees them. */
export const follows = defineCollection({
  label: 'Followed pages', titles: { de: 'Verfolgte Seiten', pl: 'Obserwowane strony', nb: 'Fulgte sider' },
  classification: 'internal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', 'app'], write: ['owner', 'app'] },
  unique: [['person', 'page']],
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    person: f.person({ required: true, label: 'Person' }),
    on: f.boolean({ required: true, label: 'Following', description: 'False once the person stopped following, so writing or commenting does not make them follow again.' }),
    comments: f.enum(['all', 'replies'], { label: 'Comments', description: 'Which comments the person is told about: all of them (unset), or only replies in threads they wrote in. Mentions are told either way.' }),
    updates: f.boolean({ label: 'All updates', description: 'True when the person chose All updates: also told when someone else changes the page. Unset means All comments or Replies and @mentions.' }),
  },
})

/** People who changed a page since its followers were last told, and when they are told next; the app keeps one per page. */
export const changes = defineCollection({
  label: 'Changes waiting to be told', titles: { de: 'Änderungen, die noch gemeldet werden', pl: 'Zmiany czekające na powiadomienie', nb: 'Endringer som venter på varsel' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['app'], write: ['app'], inherit: ['page'] },
  unique: [['page']],
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    editors: f.people({ label: 'Changed by', description: 'Waiting to be told; empty once the followers were told.' }),
    due: f.datetime({ label: 'Told at', description: 'When the followers are told about the waiting changes.' }),
    toldAt: f.datetime({ label: 'Last told', description: 'When the followers were last told; the next notice waits half an hour from it.' }),
  },
})

/** The people a page mentions who were told about it; each is told once per page. */
export const mentions = defineCollection({
  label: 'Mentions told', titles: { de: 'Gemeldete Erwähnungen', pl: 'Zgłoszone wzmianki', nb: 'Varslede omtaler' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['app'], write: ['app'] },
  unique: [['page', 'person']],
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    person: f.person({ required: true, label: 'Person' }),
  },
})

/** Reminders people set for themselves on dates mentioned on a page; saving the page moves them with their date and drops them with it. Only the person reminded sees theirs. */
export const reminders = defineCollection({
  label: 'Reminders', titles: { de: 'Erinnerungen', pl: 'Przypomnienia', nb: 'Påminnelser' },
  classification: 'internal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', 'app'], write: ['owner', 'app'] },
  unique: [['page', 'mention', 'person']],
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    mention: f.string({ required: true, maxLength: 40, label: 'Date mention' }),
    person: f.person({ required: true, label: 'Reminded' }),
    remind: f.string({ required: true, maxLength: 10, label: 'When', description: 'on: at the time, or at 9:00 on the day without one; before, before2, before7: that many days earlier; m5, m10, m15, m30, h1, h2: that many minutes or hours earlier.' }),
    zone: f.string({ maxLength: 64, label: 'Time zone' }),
    at: f.datetime({ required: true, label: 'Due' }),
    block: f.string({ maxLength: 64, label: 'Block' }),
    date: f.string({ maxLength: 10, label: 'Date' }),
    time: f.string({ maxLength: 5, label: 'Time' }),
    seen: f.boolean({ label: 'Seen in the page', description: 'Once the date was in the saved page, it is dropped when the date is removed.' }),
    timer: f.string({ maxLength: 200, label: 'Timer', description: 'Empty while the page is in the trash.' }),
    done: f.boolean({ label: 'Reminded', description: 'The person was told; the date shows as due until the reminder is taken off or the date moves.' }),
    by: f.person({ label: 'Set by', description: 'On the reminder of someone mentioned in the block of the date: the person who set the reminder there.' }),
  },
})

/** Who changed a page within an hour, for the updates of the people following it; whoever reads the page reads them. */
export const edits = defineCollection({
  label: 'Changes of pages', titles: { de: 'Änderungen an Seiten', pl: 'Zmiany stron', nb: 'Endringer på sider' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['app'], write: ['app'], inherit: ['page'] },
  unique: [['page', 'by', 'hour']],
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    by: f.person({ label: 'Changed by' }),
    hour: f.string({ required: true, maxLength: 13, label: 'Hour', description: 'The hour of the changes, as YYYY-MM-DDTHH in UTC: one record per person and hour.' }),
    at: f.datetime({ required: true, label: 'Last change' }),
  },
})

/** A slot of a row takes its access from the property access of its database. */
const SLOT = { from: 'database.fieldAccess' } as const

/** One row of a database: its title, place and property values except relations, in typed slots the database's schema names; whoever reads the row reads them. */
export const cells = defineCollection({
  label: 'Rows', titles: { de: 'Zeilen', pl: 'Wiersze', nb: 'Rader' },
  classification: 'internal',
  writes: 'actions',
  opens: '/rows/:id',
  links: { where: { status: 'active' } },
  access: { read: ['app'], write: ['app'], inherit: ['page'] },
  unique: [['page']],
  fields: {
    page: f.ref('pages', { required: true, label: 'Row' }),
    database: f.ref('pages', { required: true, label: 'Database' }),
    title: f.string({ required: true, maxLength: 300, label: 'Title', description: 'The title of the row page.' }),
    icon: f.string({ maxLength: 16, label: 'Icon', description: 'The emoji of the row page.' }),
    status: f.enum(['active', 'archived'], { required: true, label: 'Status', description: 'Whether the row page is deleted.' }),
    position: f.number({ label: 'Position', description: 'The order of the row page in its database, lowest first.' }),
    template: f.boolean({ label: 'Template', description: 'True when the row page is a template of its database; views leave it out.' }),
    editedBy: f.string({ maxLength: 64, label: 'Last edited by', description: 'The person who last changed a value, the title or the icon of the row.' }),
    seq: f.sequence({ per: 'database', pad: 9, label: 'Number' }),
    text1: f.string({ access: SLOT, maxLength: 2_000, label: 'Text 1' }),
    text2: f.string({ access: SLOT, maxLength: 2_000, label: 'Text 2' }),
    text3: f.string({ access: SLOT, maxLength: 2_000, label: 'Text 3' }),
    text4: f.string({ access: SLOT, maxLength: 2_000, label: 'Text 4' }),
    text5: f.string({ access: SLOT, maxLength: 2_000, label: 'Text 5' }),
    text6: f.string({ access: SLOT, maxLength: 2_000, label: 'Text 6' }),
    text7: f.string({ access: SLOT, maxLength: 2_000, label: 'Text 7' }),
    text8: f.string({ access: SLOT, maxLength: 2_000, label: 'Text 8' }),
    text9: f.string({ access: SLOT, maxLength: 2_000, label: 'Text 9' }),
    text10: f.string({ access: SLOT, maxLength: 2_000, label: 'Text 10' }),
    text11: f.string({ access: SLOT, maxLength: 2_000, label: 'Text 11' }),
    text12: f.string({ access: SLOT, maxLength: 2_000, label: 'Text 12' }),
    number1: f.number({ access: SLOT, label: 'Number 1' }),
    number2: f.number({ access: SLOT, label: 'Number 2' }),
    number3: f.number({ access: SLOT, label: 'Number 3' }),
    number4: f.number({ access: SLOT, label: 'Number 4' }),
    number5: f.number({ access: SLOT, label: 'Number 5' }),
    number6: f.number({ access: SLOT, label: 'Number 6' }),
    number7: f.number({ access: SLOT, label: 'Number 7' }),
    number8: f.number({ access: SLOT, label: 'Number 8' }),
    number9: f.number({ access: SLOT, label: 'Number 9' }),
    number10: f.number({ access: SLOT, label: 'Number 10' }),
    number11: f.number({ access: SLOT, label: 'Number 11' }),
    number12: f.number({ access: SLOT, label: 'Number 12' }),
    date1: f.date({ access: SLOT, label: 'Date 1' }),
    dateEnd1: f.date({ access: SLOT, label: 'Date 1 end' }),
    date2: f.date({ access: SLOT, label: 'Date 2' }),
    dateEnd2: f.date({ access: SLOT, label: 'Date 2 end' }),
    date3: f.date({ access: SLOT, label: 'Date 3' }),
    dateEnd3: f.date({ access: SLOT, label: 'Date 3 end' }),
    date4: f.date({ access: SLOT, label: 'Date 4' }),
    dateEnd4: f.date({ access: SLOT, label: 'Date 4 end' }),
    date5: f.date({ access: SLOT, label: 'Date 5' }),
    dateEnd5: f.date({ access: SLOT, label: 'Date 5 end' }),
    date6: f.date({ access: SLOT, label: 'Date 6' }),
    dateEnd6: f.date({ access: SLOT, label: 'Date 6 end' }),
    date7: f.date({ access: SLOT, label: 'Date 7' }),
    dateEnd7: f.date({ access: SLOT, label: 'Date 7 end' }),
    date8: f.date({ access: SLOT, label: 'Date 8' }),
    dateEnd8: f.date({ access: SLOT, label: 'Date 8 end' }),
    time1: f.string({ access: SLOT, maxLength: 11, label: 'Date 1 time', description: 'The times of day of the date and its end as HH:MM|HH:MM, when its property includes the time.' }),
    time2: f.string({ access: SLOT, maxLength: 11, label: 'Date 2 time', description: 'The times of day of the date and its end as HH:MM|HH:MM, when its property includes the time.' }),
    time3: f.string({ access: SLOT, maxLength: 11, label: 'Date 3 time', description: 'The times of day of the date and its end as HH:MM|HH:MM, when its property includes the time.' }),
    time4: f.string({ access: SLOT, maxLength: 11, label: 'Date 4 time', description: 'The times of day of the date and its end as HH:MM|HH:MM, when its property includes the time.' }),
    time5: f.string({ access: SLOT, maxLength: 11, label: 'Date 5 time', description: 'The times of day of the date and its end as HH:MM|HH:MM, when its property includes the time.' }),
    time6: f.string({ access: SLOT, maxLength: 11, label: 'Date 6 time', description: 'The times of day of the date and its end as HH:MM|HH:MM, when its property includes the time.' }),
    time7: f.string({ access: SLOT, maxLength: 11, label: 'Date 7 time', description: 'The times of day of the date and its end as HH:MM|HH:MM, when its property includes the time.' }),
    time8: f.string({ access: SLOT, maxLength: 11, label: 'Date 8 time', description: 'The times of day of the date and its end as HH:MM|HH:MM, when its property includes the time.' }),
    select1: f.string({ access: SLOT, maxLength: 40, label: 'Select 1' }),
    select2: f.string({ access: SLOT, maxLength: 40, label: 'Select 2' }),
    select3: f.string({ access: SLOT, maxLength: 40, label: 'Select 3' }),
    select4: f.string({ access: SLOT, maxLength: 40, label: 'Select 4' }),
    select5: f.string({ access: SLOT, maxLength: 40, label: 'Select 5' }),
    select6: f.string({ access: SLOT, maxLength: 40, label: 'Select 6' }),
    select7: f.string({ access: SLOT, maxLength: 40, label: 'Select 7' }),
    select8: f.string({ access: SLOT, maxLength: 40, label: 'Select 8' }),
    select9: f.string({ access: SLOT, maxLength: 40, label: 'Select 9' }),
    select10: f.string({ access: SLOT, maxLength: 40, label: 'Select 10' }),
    select11: f.string({ access: SLOT, maxLength: 40, label: 'Select 11' }),
    select12: f.string({ access: SLOT, maxLength: 40, label: 'Select 12' }),
    multi1: f.string({ access: SLOT, maxLength: 2_000, label: 'Multi-select 1', description: 'Option ids written as |id|id|.' }),
    multi2: f.string({ access: SLOT, maxLength: 2_000, label: 'Multi-select 2', description: 'Option ids written as |id|id|.' }),
    multi3: f.string({ access: SLOT, maxLength: 2_000, label: 'Multi-select 3', description: 'Option ids written as |id|id|.' }),
    multi4: f.string({ access: SLOT, maxLength: 2_000, label: 'Multi-select 4', description: 'Option ids written as |id|id|.' }),
    multi5: f.string({ access: SLOT, maxLength: 2_000, label: 'Multi-select 5', description: 'Option ids written as |id|id|.' }),
    multi6: f.string({ access: SLOT, maxLength: 2_000, label: 'Multi-select 6', description: 'Option ids written as |id|id|.' }),
    multi7: f.string({ access: SLOT, maxLength: 2_000, label: 'Multi-select 7', description: 'Option ids written as |id|id|.' }),
    multi8: f.string({ access: SLOT, maxLength: 2_000, label: 'Multi-select 8', description: 'Option ids written as |id|id|.' }),
    checkbox1: f.boolean({ access: SLOT, label: 'Checkbox 1' }),
    checkbox2: f.boolean({ access: SLOT, label: 'Checkbox 2' }),
    checkbox3: f.boolean({ access: SLOT, label: 'Checkbox 3' }),
    checkbox4: f.boolean({ access: SLOT, label: 'Checkbox 4' }),
    checkbox5: f.boolean({ access: SLOT, label: 'Checkbox 5' }),
    checkbox6: f.boolean({ access: SLOT, label: 'Checkbox 6' }),
    checkbox7: f.boolean({ access: SLOT, label: 'Checkbox 7' }),
    checkbox8: f.boolean({ access: SLOT, label: 'Checkbox 8' }),
    checkbox9: f.boolean({ access: SLOT, label: 'Checkbox 9' }),
    checkbox10: f.boolean({ access: SLOT, label: 'Checkbox 10' }),
    url1: f.string({ access: SLOT, maxLength: 2_000, label: 'URL 1' }),
    url2: f.string({ access: SLOT, maxLength: 2_000, label: 'URL 2' }),
    url3: f.string({ access: SLOT, maxLength: 2_000, label: 'URL 3' }),
    url4: f.string({ access: SLOT, maxLength: 2_000, label: 'URL 4' }),
    url5: f.string({ access: SLOT, maxLength: 2_000, label: 'URL 5' }),
    url6: f.string({ access: SLOT, maxLength: 2_000, label: 'URL 6' }),
    person1: f.people({ access: SLOT, label: 'People 1' }),
    person2: f.people({ access: SLOT, label: 'People 2' }),
    person3: f.people({ access: SLOT, label: 'People 3' }),
    person4: f.people({ access: SLOT, label: 'People 4' }),
  },
})

/** The relations of one row of a database, kept apart from its other values so share links never reach them; whoever reads the row reads them. */
export const relationCells = defineCollection({
  label: 'Row relations', titles: { de: 'Beziehungen zwischen Zeilen', pl: 'Relacje wierszy', nb: 'Radrelasjoner' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['app'], write: ['app'], inherit: ['page'] },
  unique: [['page']],
  fields: {
    page: f.ref('pages', { required: true, label: 'Row' }),
    database: f.ref('pages', { required: true, label: 'Database' }),
    relation1: f.refs('pages', { access: SLOT, onDelete: 'remove', label: 'Relation 1' }),
    relation2: f.refs('pages', { access: SLOT, onDelete: 'remove', label: 'Relation 2' }),
    relation3: f.refs('pages', { access: SLOT, onDelete: 'remove', label: 'Relation 3' }),
    relation4: f.refs('pages', { access: SLOT, onDelete: 'remove', label: 'Relation 4' }),
  },
})

export const cellFiles = defineCollection({
  label: 'Row files', titles: { de: 'Dateien von Zeilen', pl: 'Pliki wierszy', nb: 'Filer i rader' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['app'], write: ['app'], inherit: ['page'] },
  fields: {
    page: f.ref('pages', { required: true, label: 'Row' }),
    database: f.ref('pages', { required: true, label: 'Database' }),
    property: f.string({ required: true, maxLength: 20, label: 'Property', description: 'The Files & media property of the database the file is a value of.' }),
    file: f.file({ maxSizeMb: PAGE_FILE_MB, label: 'File', description: 'An uploaded file; empty for a link to a file in a cloud storage.' }),
    link: f.json<CellLink>({ label: 'Cloud file', description: 'A link to a file in Google Drive or OneDrive, with the name and kind last read through the person who added it.' }),
    position: f.number({ label: 'Position', description: 'Order among the files of the same row and property, lowest first; the order they were added in when not set.' }),
  },
})

export const aiFills = defineCollection({
  label: 'Filled by AI', titles: { de: 'Von KI ausgefüllt', pl: 'Wypełnione przez AI', nb: 'Fylt ut av KI' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['app'], write: ['app'], inherit: ['page'] },
  unique: [['page', 'property']],
  fields: {
    page: f.ref('pages', { required: true, label: 'Row' }),
    database: f.ref('pages', { required: true, label: 'Database' }),
    property: f.string({ required: true, maxLength: 20, label: 'Property', description: 'The property of the database the AI filled.' }),
    input: f.string({ required: true, maxLength: 64, label: 'Filled from', description: 'A fingerprint of what the AI read for the value, so it fills the cell again only when that changed.' }),
  },
})

export const verifications = defineCollection({
  label: 'Verified rows', titles: { de: 'Geprüfte Zeilen', pl: 'Zweryfikowane wiersze', nb: 'Verifiserte rader' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['app'], write: ['app'], inherit: ['page'] },
  unique: [['page', 'property']],
  fields: {
    page: f.ref('pages', { required: true, label: 'Row' }),
    database: f.ref('pages', { required: true, label: 'Database' }),
    property: f.string({ required: true, maxLength: 20, label: 'Property', description: 'The verification property of the database.' }),
    by: f.person({ required: true, label: 'Verified by' }),
    at: f.datetime({ required: true, label: 'Verified at' }),
    until: f.datetime({ label: 'Verified until', description: 'Empty while the row stays verified until someone takes it back.' }),
    expired: f.boolean({ label: 'Expired', description: 'True once the time ran out; the row reads as unverified.' }),
  },
})

/** Ways to look at a database: its type, filters, sorts, grouping and shown properties; whoever reads the database reads them. */
export const views = defineCollection({
  label: 'Views', titles: { de: 'Ansichten', pl: 'Widoki', nb: 'Visninger' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['app'], write: ['app'], inherit: ['database'] },
  fields: {
    database: f.ref('pages', { required: true, label: 'Database' }),
    name: f.string({ required: true, maxLength: 100, label: 'Name' }),
    type: f.enum(VIEW_TYPES, { required: true, label: 'Type' }),
    position: f.number({ label: 'Position', description: 'Order among the views of the database, lowest first.' }),
    query: f.json<ViewQuery>({ label: 'Filters and sorts', description: 'What the view keeps and in which order, read and written as a whole.' }),
    groupBy: f.string({ maxLength: 20, label: 'Group by', description: 'The property a board groups its cards by.' }),
    shown: f.json<string[]>({ label: 'Shown properties', description: 'The properties the view shows, in order; empty shows all.' }),
    layout: f.json<ViewLayout>({ label: 'Columns', description: 'The order of the columns of a table and their widths in pixels.' }),
    dateBy: f.string({ maxLength: 20, label: 'Dates from', description: 'The date property a calendar or timeline places its rows by.' }),
    endBy: f.string({ maxLength: 20, label: 'Ends from', description: 'A second date property a timeline takes the end of a row from; without it the end of the date range.' }),
    coverBy: f.enum(['page', 'none'], { label: 'Card picture', description: 'What a gallery shows on top of each card: the cover of the row page or nothing.' }),
    subGroupBy: f.string({ maxLength: 20, label: 'Sub-group by', description: 'The property the groups of a view are grouped by again.' }),
    display: f.json<ViewDisplay>({ label: 'Display', description: 'How the view shows its rows: collapsed and hidden groups, calculations per property, wrapped cells, frozen columns, card size and preview, timeline zoom and table, calendar weekends and week or month, the colour rules of its rows, and whether it shows the database title and the row icons.' }),
    chart: f.json<ChartSpec>({ label: 'Chart', description: 'What a chart draws: its kind, the property it groups rows by, what it measures and how it shows the groups.' }),
    limit: f.number({ integer: true, min: 10, max: 100, label: 'Load limit', description: 'How many rows a table, list or gallery shows before "Load more": 10, 25, 50 or 100; every row when not set.' }),
    openIn: f.enum(OPEN_IN, { label: 'Open pages in', description: 'How a row opens from the view: beside it (side, when not set), in the middle (center) or as a full page.' }),
    description: f.string({ maxLength: 500, label: 'Description', description: 'A line about the view, shown under the view tabs.' }),
    tiles: f.json<DashboardTiles>({ label: 'Dashboard tiles', description: 'On a dashboard view: its charts and numbers in order, each drawn from another view of the database or of another database (`database`), with its width in columns of four and its height in rows.' }),
    holder: f.string({ maxLength: 200, label: 'Linked view in', description: 'On a view of a linked view block: the page and block it belongs to, as <page>:<block>; empty on the views of the database itself.' }),
  },
})

/** The form a form view of a database shows: its questions and who may answer it; whoever reads the database reads it, and every member while it is open to the workspace. */
export const forms = defineCollection({
  label: 'Forms', titles: { de: 'Formulare', pl: 'Formularze', nb: 'Skjemaer' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members:members', 'app'], write: ['app'], inherit: ['database'] },
  unique: [['view']],
  fields: {
    view: f.ref('views', { required: true, label: 'View' }),
    database: f.ref('pages', { required: true, label: 'Database' }),
    title: f.string({ required: true, maxLength: 200, label: 'Title' }),
    description: f.text({ maxLength: 2_000, label: 'Description' }),
    questions: f.json<FormQuestions>({ label: 'Questions', description: 'The properties asked for, in order, with their names, types and options as they were when the form was saved, whether each is required and a line about it.' }),
    audience: f.enum(FORM_AUDIENCES, { required: true, label: 'Who may answer', description: 'People who may read the database, every member of the workspace, or anyone with the link.' }),
    members: f.boolean({ label: 'Open to the workspace', description: 'True while every member may open and answer the form.' }),
    open: f.boolean({ label: 'Taking answers', description: 'False once the form takes no more answers.' }),
    opener: f.person({ label: 'Opened to anyone by', description: 'Who last opened the form to anyone with the link.' }),
    look: f.json<FormLook>({ label: 'Look and answers', description: 'The icon of the form, the text of its submit button and of the screen after sending, whether answers by members are kept without their name (`anonymous`), what members get on the page their answer made (`access`: none, view or edit), mail copies (`copy`, `copyIssue`).' }),
    cover: f.file({ accept: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'], maxSizeMb: 5, label: 'Cover', description: 'A picture across the top of the form.' }),
  },
})

/** An answer to a form by someone who may not add rows to its database, until the app has made the row; only that person sees it. */
export const responses = defineCollection({
  label: 'Form answers', titles: { de: 'Formularantworten', pl: 'Odpowiedzi z formularzy', nb: 'Skjemasvar' },
  classification: 'internal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', 'app'], write: ['owner', 'app'] },
  fields: {
    form: f.ref('forms', { onDelete: 'nullify', label: 'Form' }),
    person: f.person({ required: true, label: 'Answered by' }),
    title: f.string({ maxLength: 300, label: 'Title' }),
    answers: f.json<Record<string, unknown>>({ label: 'Answers', description: 'The values given, by property id.' }),
  },
})

/** Which row of a database each row of its copy was made from, while the copy is being made; dropped once the copy's links between its own rows are set. */
export const rowCopies = defineCollection({
  label: 'Rows being copied', titles: { de: 'Zeilen, die kopiert werden', pl: 'Kopiowane wiersze', nb: 'Rader som kopieres' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['app'], write: ['app'], inherit: ['database'] },
  unique: [['database', 'from']],
  fields: {
    database: f.ref('pages', { required: true, label: 'Copy', description: 'The database made as a copy.' }),
    from: f.string({ required: true, maxLength: 64, label: 'Row copied' }),
    to: f.string({ required: true, maxLength: 64, label: 'Its copy' }),
    linked: f.boolean({ label: 'Linked', description: 'True once the copy links to the copies of the rows its row linked to.' }),
  },
})

/** The filters and sorts a person set on a view for themselves, until they reset them or save them for everyone; only that person sees them. */
export const viewPrefs = defineCollection({
  label: 'My view filters', titles: { de: 'Meine Ansichtsfilter', pl: 'Moje filtry widoku', nb: 'Mine visningsfiltre' },
  classification: 'internal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner'], write: ['owner'] },
  unique: [['view', 'person']],
  fields: {
    view: f.string({ required: true, maxLength: 64, label: 'View' }),
    database: f.string({ required: true, maxLength: 64, label: 'Database' }),
    person: f.person({ required: true, label: 'Person' }),
    query: f.json<ViewQuery>({ label: 'Filters and sorts', description: 'What the view keeps and in which order for this person, read and written as a whole.' }),
  },
})

/** The shortcuts at the top of a person's sidebar, in order; only that person sees and changes them. */
export const shortcuts = defineCollection({
  label: 'Sidebar shortcuts', titles: { de: 'Verknüpfungen in der Seitenleiste', pl: 'Skróty na pasku bocznym', nb: 'Snarveier i sidefeltet' },
  classification: 'internal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner'], write: ['owner'] },
  unique: [['person']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    entries: f.json<{ keys: string[] }>({ label: 'Shortcuts', description: `In order, at most ${MOST_SHORTCUTS}: page, database or library for New page, New database and Library, or p:<page id> for a page.` }),
  },
})

/** What a database does by itself when a row is added or changed, or at a time of day: when, which rows, what it does, and how its last run went; whoever reads the database reads them. */
export const automations = defineCollection({
  label: 'Automations', titles: { de: 'Automatisierungen', pl: 'Automatyzacje', nb: 'Automatiseringer' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['app'], write: ['app'], inherit: ['database'] },
  fields: {
    database: f.ref('pages', { required: true, label: 'Database' }),
    name: f.string({ required: true, maxLength: 100, label: 'Name' }),
    on: f.boolean({ label: 'On' }),
    rule: f.json<AutomationRule>({ label: 'Rule', description: 'When it runs (a row added, a property edited, every day, week, month or year at a time), the filters a row passes, and what it does in order.' }),
    zone: f.string({ maxLength: 64, label: 'Time zone', description: 'Where its time of day and today are taken.' }),
    timer: f.string({ maxLength: 200, label: 'Next run', description: 'The waiting timer of an automation that runs at a time; empty otherwise.' }),
    lastRun: f.datetime({ label: 'Last ran' }),
    lastStatus: f.enum(['done', 'failed'], { label: 'Last run' }),
    lastError: f.string({ maxLength: 500, label: 'Why it failed' }),
    secret: f.string({ maxLength: 100, label: 'Signing key', description: 'Signs what its webhooks send, so the receiver can check it came from this automation.' }),
  },
})

/** A Notion export a person brings in as pages: the uploaded archive and how far the import got; only that person sees it. */
export const imports = defineCollection({
  label: 'Imports', titles: { de: 'Importe', pl: 'Importy', nb: 'Importer' },
  classification: 'internal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', 'app'], write: ['owner', 'app'] },
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    parent: f.ref('pages', { label: 'Into', description: 'The space or page the imported pages go into; for an import as a new space, the space it made.' }),
    source: f.json<{ kind: 'confluence'; account: string; site: string; space: string; spaceId: string; name: string; homepage: string | null }>({ label: 'Read from', description: 'For an import read through a Confluence connection instead of an archive: the connection, the site and the space.' }),
    asSpace: f.boolean({ label: 'As a new space', description: 'The import makes a new private space: its only top page becomes the space, or a space named after the archive holds its top pages.' }),
    archive: f.file({ accept: ['application/zip', 'application/x-zip-compressed'], maxSizeMb: 25, label: 'Archive', description: 'The exported .zip, Markdown and CSV.' }),
    plan: f.file({ accept: ['application/json'], maxSizeMb: 10, label: 'Plan', description: 'The pages the archive holds and where each goes, worked out once when the import starts.' }),
    phase: f.enum(['planning', 'creating', 'filling', 'done', 'failed', 'discarded'], { required: true, label: 'Phase' }),
    failedIn: f.enum(['planning', 'creating', 'filling'], { label: 'Stopped while', description: 'The step an import stopped in when it can go on from there; empty when the archive itself was refused.' }),
    running: f.datetime({ label: 'Step started', description: 'When the step under way started; one step runs at a time.' }),
    unpacked: f.number({ integer: true, min: 0, label: 'Bytes unpacked', description: 'What the steps bringing in text and files unpacked so far; the import stops past the cap.' }),
    read: f.number({ integer: true, min: 0, label: 'Bytes read', description: 'How much of the archive those steps read so far.' }),
    skipped: f.json<string[]>({ label: 'Files left out', description: 'Up to twenty paths left out: held twice (the first of each was taken), too large to bring in, or a Confluence file that could not be fetched, with the reason in brackets.' }),
    total: f.number({ integer: true, min: 0, label: 'Pages in the archive' }),
    made: f.number({ integer: true, min: 0, label: 'Pages made' }),
    filled: f.number({ integer: true, min: 0, label: 'Pages filled' }),
    error: f.string({ maxLength: 500, label: 'Why it stopped' }),
  },
})

/** Which page each file of an import became, so a later step finds it and links between pages resolve. */
export const importItems = defineCollection({
  label: 'Imported pages', titles: { de: 'Importierte Seiten', pl: 'Zaimportowane strony', nb: 'Importerte sider' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['app'], write: ['app'], inherit: ['import'] },
  unique: [['import', 'key']],
  fields: {
    import: f.ref('imports', { required: true, label: 'Import' }),
    key: f.string({ required: true, maxLength: 64, label: 'Key', description: 'The id the export gave the page, or a hash of its path.' }),
    page: f.ref('pages', { label: 'Page', description: 'Empty while the page is being made.' }),
    filled: f.boolean({ label: 'Filled', description: 'True once its text and files are in.' }),
    archive: f.file({ accept: ['application/zip', 'application/x-zip-compressed'], maxSizeMb: 25, label: 'Archive part', description: 'On a row keyed part:<n>: a further part of an archive too large for one upload.' }),
    texts: f.file({ accept: ['application/json'], maxSizeMb: 25, label: 'Texts of a part', description: 'On a row keyed texts:<n>: the pages and file paths read from part n while the import works out its pages, one part a step.' }),
  },
})

/** A page on the web as visitors read it at /p/<slug>: written from the page, without people or the ids of pages. Visitors list only pages search engines may find; members read every page that is on the web. */
export const published = defineCollection({
  label: 'Published pages', titles: { de: 'Veröffentlichte Seiten', pl: 'Opublikowane strony', nb: 'Publiserte sider' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['visitors:listed', 'members:live', 'admin', 'app'], write: ['members', 'admin', 'app'] },
  unique: [['slug']],
  fields: {
    slug: f.string({ required: true, maxLength: 80, label: 'Address', description: 'Visitors open the page at /p/<slug>.' }),
    title: f.string({ required: true, maxLength: 300, search: true, label: 'Title' }),
    icon: f.string({ maxLength: 16, label: 'Icon' }),
    description: f.string({ maxLength: 300, label: 'Description', description: 'The first words of the page, for search engines and link previews.' }),
    body: f.text({ maxLength: 50_100, search: true, label: 'Text', description: 'What visitors read, as Markdown, without people, comments or pages they cannot open.' }),
    above: f.string({ maxLength: 80, label: 'Inside', description: 'The address of the published page this one sits in.' }),
    group: f.string({ maxLength: 40, label: 'Published together', description: 'The same random key on every page published together.' }),
    live: f.boolean({ label: 'On the web', description: 'Members and visitors with the address read the page while this is true.' }),
    indexed: f.boolean({ label: 'Found by search engines' }),
    listed: f.boolean({ label: 'Listed', description: 'On the web and found by search engines: visitors may list it.' }),
    picture: f.file({ accept: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'], maxSizeMb: 10, label: 'Picture', description: 'Where copies of the pictures of the page are uploaded; the text holds them, so visitors who read the page see them.' }),
    copies: f.text({ maxLength: 2_000, label: 'Pictures shown', description: 'The ids of the copies of pictures the text shows, one a line; the page drawn for search engines shows only these.' }),
    seoTitle: f.string({ maxLength: 300, label: 'Title for search engines', description: 'Shown by search engines and link previews in place of the title; the title when not set.' }),
    image: f.string({ maxLength: 64, label: 'Preview picture', description: 'The copy of the picture link previews show, one of the pictures shown.' }),
  },
})

/** Which page each published page was written from, who published it, where it sat and how it and the pages above it were shared then. Its publisher, people who may read the page and workspace admins read it. */
export const publications = defineCollection({
  label: 'Publications', titles: { de: 'Veröffentlichungen', pl: 'Publikacje', nb: 'Publikasjoner' },
  classification: 'internal',
  writes: 'actions',
  access: { owner: 'publisher', read: ['owner', 'admin', 'app'], write: ['owner', 'admin', 'app'], inherit: ['page'] },
  unique: [['page'], ['published']],
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    root: f.ref('pages', { required: true, label: 'Published with', description: 'The page whose publishing took this one along; the page itself for that one.' }),
    published: f.ref('published', { required: true, label: 'Published page' }),
    publisher: f.person({ required: true, label: 'Published by' }),
    parent: f.string({ maxLength: 64, label: 'Place', description: 'Where the page sat when it was published; a move takes it off the web.' }),
    chain: f.refs('pages', { label: 'Pages above', description: 'The page and the pages above it when it was published.' }),
    sharing: f.string({ maxLength: 64, label: 'Sharing', description: 'A fingerprint of who could read the page and the pages above it when it was published; a change takes it off the web.' }),
    inside: f.boolean({ label: 'With the pages inside', description: 'The page was published with the pages inside it, so pages made or moved into it later go on the web too.' }),
    pictures: f.text({ maxLength: 4_000, label: 'Pictures', description: 'Which picture of the page each copy on the web was made from, one pair of file ids a line.' }),
    size: f.number({ integer: true, min: 0, label: 'Pages published together', description: 'On the page published first: how many pages went on the web with it, kept to add pages one at a time.' }),
    ownSlug: f.boolean({ label: 'Address chosen', description: 'The publisher chose the address; publishing again keeps it.' }),
    seoTitle: f.string({ maxLength: 300, label: 'Title for search engines' }),
    seoDescription: f.string({ maxLength: 300, label: 'Description for search engines', description: 'In place of the first words of the page.' }),
    image: f.string({ maxLength: 64, label: 'Preview picture', description: 'The picture of the page, by its file id, that link previews show.' }),
    computed: f.json<string[]>({ label: 'Formulas and rollups shown', description: 'On a database: the formula and rollup properties the publisher put on the web.' }),
  },
})

/** Pages under a page on the web that wait for a title before they go on the web too, and pages taken off the web when they moved or their sharing changed, which stay off until someone publishes them again. */
export const webHolds = defineCollection({
  label: 'Pages held off the web', titles: { de: 'Nicht veröffentlichte Seiten', pl: 'Strony wstrzymane z publikacji', nb: 'Sider holdt unna nettet' },
  classification: 'internal',
  writes: 'actions',
  unique: [['page']],
  access: { read: ['app'], write: ['app'], inherit: ['page'] },
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    by: f.person({ label: 'Made or moved by', description: 'Who made or moved the page in, credited as its publisher once it goes on the web.' }),
    taken: f.boolean({ label: 'Taken off', description: 'The page was taken off the web; it goes on again only when someone publishes it.' }),
  },
})

export const PDF_SIZES = ['A4', 'Letter'] as const

export const SITE_ICON_TYPES = ['image/png', 'image/x-icon', 'image/vnd.microsoft.icon', 'image/gif', 'image/jpeg', 'image/webp']

/** An export of every page a workspace admin may read, made in steps: the plan names each page and its path in the archive, the parts hold what was exported. */
export const workspaceExports = defineCollection({
  label: 'Workspace exports', titles: { de: 'Workspace-Exporte', pl: 'Eksporty przestrzeni roboczej', nb: 'Eksporter av arbeidsområdet' },
  classification: 'internal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', 'app'], write: ['owner', 'app'] },
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    status: f.enum(['running', 'done', 'failed'], { required: true, label: 'Status' }),
    plan: f.file({ accept: ['application/json'], maxSizeMb: 25, label: 'Plan', description: 'Every page to export with its path in the archive, as JSON.' }),
    total: f.number({ integer: true, min: 0, label: 'Pages' }),
    done: f.number({ integer: true, min: 0, label: 'Pages exported' }),
    cut: f.boolean({ label: 'Cut short', description: 'There were more pages than one export holds; the first ones were exported.' }),
    error: f.string({ maxLength: 500, label: 'Why it failed' }),
  },
})

/** One step of a workspace export: the pages, tables and files it exported, as JSON. */
export const exportParts = defineCollection({
  label: 'Parts of workspace exports', titles: { de: 'Teile von Workspace-Exporten', pl: 'Części eksportów przestrzeni roboczej', nb: 'Deler av eksport av arbeidsområdet' },
  classification: 'internal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', 'app'], write: ['owner', 'app'] },
  fields: {
    export: f.ref('workspaceExports', { required: true, label: 'Export' }),
    person: f.person({ required: true, label: 'Person' }),
    number: f.number({ integer: true, min: 1, required: true, label: 'Number' }),
    file: f.file({ accept: ['application/json'], maxSizeMb: 25, label: 'Part' }),
  },
})

export const pdfExports = defineCollection({
  label: 'PDF exports', titles: { de: 'PDF-Exporte', pl: 'Eksporty PDF', nb: 'PDF-eksporter' },
  classification: 'internal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', 'app'], write: ['owner', 'app'] },
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    page: f.ref('pages', { required: true, label: 'Page' }),
    source: f.file({ accept: ['text/html'], maxSizeMb: 25, label: 'Document', description: 'The page as one HTML document, as the browser drew it for the PDF.' }),
    job: f.string({ maxLength: 64, label: 'Job' }),
    status: f.enum(['rendering', 'done', 'failed'], { required: true, label: 'Status' }),
    file: f.file({ accept: ['application/pdf'], maxSizeMb: 200, label: 'PDF' }),
    error: f.string({ maxLength: 500, label: 'Why it failed' }),
  },
})

export const linkShares = defineCollection({
  label: 'Share links made', titles: { de: 'Erstellte Freigabelinks', pl: 'Utworzone linki udostępniania', nb: 'Opprettede delingslenker' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['admin', 'app'], write: ['admin', 'app'], inherit: ['page'] },
  unique: [['link']],
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    link: f.string({ required: true, maxLength: 40, label: 'Link' }),
    expiresAt: f.datetime({ label: 'Ends at' }),
    revokedAt: f.datetime({ label: 'Ended at' }),
  },
})

/** Workspace settings of the app, one record; only admins change them. */
export const settings = defineCollection({
  label: 'Settings', titles: { de: 'Einstellungen', pl: 'Ustawienia', nb: 'Innstillinger' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: ['admin', 'app'] },
  fields: {
    membersPublish: f.boolean({ label: 'Members publish to the web', description: 'Whether members may publish pages to the web, make share links and open forms to anyone with the link; on when not set.' }),
    viewHistory: f.boolean({ label: 'View history', description: 'Whether the app keeps who viewed pages, for people who may change them; on when not set.' }),
    emojiAdminsOnly: f.boolean({ label: 'Only admins add emoji', description: 'Whether only workspace admins add and remove custom emoji; everyone may when not set.' }),
    trashDays: f.number({ integer: true, min: 1, max: 3650, label: 'Days in the trash', description: 'How long a deleted page stays in the trash before it is deleted for good; 30 when not set. Pages deleted before a change keep their date.' }),
    membersCreateSpaces: f.boolean({ label: 'Members create spaces', description: 'Whether everyone in the workspace may create spaces; only admins when not set.' }),
    membersExport: f.boolean({ label: 'Members export pages', description: 'Whether members may export pages as Markdown, HTML or PDF; on when not set. Admins always may.' }),
    accessRequests: f.boolean({ label: 'Access requests', description: 'Whether members may ask the people with full access to a page they cannot open to share it; on when not set.' }),
  },
})

/** The published site as a whole: the workspace domain it is served under, its home page and a banner on every published page. One record; visitors read it, workspace admins change it. */
export const site = defineCollection({
  label: 'Published site', titles: { de: 'Veröffentlichte Website', pl: 'Opublikowana witryna', nb: 'Publisert nettsted' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['visitors:shown', 'members', 'app'], write: ['admin', 'app'] },
  fields: {
    shown: f.boolean({ label: 'Shown', description: 'Always true, so visitors read the record.' }),
    domain: f.string({ maxLength: 253, label: 'Domain', description: 'The workspace domain, such as www.example.com, the published pages are served under.' }),
    home: f.string({ maxLength: 80, label: 'Home page', description: 'The address slug of the published page the domain opens with.' }),
    banner: f.string({ maxLength: 200, label: 'Banner', description: 'A line shown above every published page.' }),
    bannerLink: f.string({ maxLength: 2_000, label: 'Banner link', description: 'Where the banner leads, an https address.' }),
    icon: f.file({ accept: SITE_ICON_TYPES, maxSizeMb: 1, label: 'Site icon', description: 'The small picture browsers show in the tab of every published page.' }),
  },
})

export type SiteLink = { label: string; url: string }

/** The navigation links at the top of every published page, in order; visitors read them, workspace admins change them. */
export const siteLinks = defineCollection({
  label: 'Site navigation links', titles: { de: 'Navigationslinks der Website', pl: 'Linki nawigacji witryny', nb: 'Navigasjonslenker på nettstedet' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['visitors:shown', 'members', 'app'], write: ['admin', 'app'] },
  fields: {
    shown: f.boolean({ label: 'Shown', description: 'Always true, so visitors read the link.' }),
    label: f.string({ required: true, maxLength: 60, label: 'Label' }),
    url: f.string({ required: true, maxLength: 2_000, label: 'Address', description: 'An https address or a published page as /p/<slug>.' }),
    position: f.number({ label: 'Position', description: 'Order among the links, lowest first.' }),
  },
})

export const UPDATE_KINDS = ['text', 'title', 'icon'] as const
export type UpdateKind = (typeof UPDATE_KINDS)[number]
export type DiffPart = { op: 'same' | 'added' | 'removed'; text: string }

/** What changed on a page, change by change, for its Updates: the words added and removed, a new title or icon, who changed it and the version it made; whoever reads the page reads them. */
export const updates = defineCollection({
  label: 'Updates of pages', titles: { de: 'Aktualisierungen von Seiten', pl: 'Aktualizacje stron', nb: 'Oppdateringer av sider' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['app'], write: ['app'], inherit: ['page'] },
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    by: f.person({ label: 'Changed by' }),
    kind: f.enum(UPDATE_KINDS, { required: true, label: 'What changed' }),
    before: f.string({ maxLength: 300, label: 'Before', description: 'The title or icon before a change of it.' }),
    after: f.string({ maxLength: 300, label: 'After', description: 'The title or icon after a change of it.' }),
    diff: f.text({ maxLength: 9_000, label: 'Changes', description: 'The text around a change of what the page says, with the words added written as {+words+} and the words removed as [-words-].' }),
    file: f.string({ maxLength: 64, label: 'Version', description: 'The content file the change made, to open that version.' }),
  },
})

/** Names people gave versions of a page in its version history; whoever reads the page reads them. */
export const versionNames = defineCollection({
  label: 'Named versions', titles: { de: 'Benannte Versionen', pl: 'Nazwane wersje', nb: 'Navngitte versjoner' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['app'], write: ['app'], inherit: ['page'] },
  unique: [['page', 'file']],
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    file: f.string({ required: true, maxLength: 64, label: 'Version', description: 'The content file of the version.' }),
    name: f.string({ required: true, maxLength: 100, label: 'Name' }),
    by: f.person({ label: 'Named by' }),
  },
})

/** Whether a person lets people who may change a page see that they viewed it; one per person, read by everyone in the workspace so page analytics leave them out. */
export const viewerSettings = defineCollection({
  label: 'View history choices', titles: { de: 'Auswahl zum Ansichtsverlauf', pl: 'Wybory historii widoków', nb: 'Valg for visningshistorikk' },
  classification: 'internal',
  writes: 'actions',
  access: { owner: 'person', read: ['members', 'app'], write: ['owner', 'app'] },
  unique: [['person']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    hidden: f.boolean({ label: 'View history hidden', description: 'True when the person does not let editors see their views; their views still count.' }),
  },
})

/** A person's own state of a comment thread: marked unread, or replies muted; only that person sees it. */
export const threadStates = defineCollection({
  label: 'Thread states', titles: { de: 'Thread-Zustände', pl: 'Stany wątków', nb: 'Trådstatuser' },
  classification: 'internal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', 'app'], write: ['owner', 'app'] },
  unique: [['thread', 'person']],
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    thread: f.string({ required: true, maxLength: 64, label: 'Thread', description: 'The first comment of the thread.' }),
    person: f.person({ required: true, label: 'Person' }),
    unread: f.boolean({ label: 'Marked unread' }),
    muted: f.boolean({ label: 'Replies muted', description: 'The person is not told about replies in the thread.' }),
  },
})

/** Files attached to comments; whoever reads the page reads them. */
export const commentFiles = defineCollection({
  label: 'Comment files', titles: { de: 'Dateien in Kommentaren', pl: 'Pliki w komentarzach', nb: 'Filer i kommentarer' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['app'], write: ['commenters:page', 'app'], inherit: ['page'] },
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    comment: f.string({ required: true, maxLength: 64, label: 'Comment' }),
    file: f.file({ required: true, maxSizeMb: 20, label: 'File' }),
  },
})

/** The workspace's own emoji for page icons, by name; everyone in the workspace sees them. */
export const emoji = defineCollection({
  label: 'Custom emoji', titles: { de: 'Eigene Emoji', pl: 'Własne emoji', nb: 'Egne emoji' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: ['members', 'app'] },
  unique: [['name']],
  fields: {
    name: f.string({ required: true, maxLength: 40, label: 'Name', description: 'Lowercase letters, digits, - and _.' }),
    file: f.file({ required: true, accept: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'], maxSizeMb: 1, label: 'Picture' }),
    by: f.person({ label: 'Added by' }),
  },
})

/** Who opened a page on a day, for the page's analytics; kept 90 days. Each person writes their own; only people who may change the page read everyone's. */
export const pageViews = defineCollection({
  label: 'Page views', titles: { de: 'Seitenaufrufe', pl: 'Wyświetlenia stron', nb: 'Sidevisninger' },
  classification: 'internal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', 'writers:page', 'app'], write: ['owner', 'app'] },
  unique: [['page', 'person', 'day']],
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    person: f.person({ required: true, label: 'Viewed by' }),
    day: f.string({ required: true, maxLength: 10, label: 'Day', description: 'The day of the views, as YYYY-MM-DD in UTC: one record per person and day.' }),
    at: f.datetime({ required: true, label: 'Last viewed' }),
  },
})

/** When a person last asked the model to write, to keep them within the hourly limit. */
export const aiCalls = defineCollection({
  label: 'Writing with AI', titles: { de: 'Schreiben mit KI', pl: 'Pisanie z AI', nb: 'Skriving med KI' },
  classification: 'internal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', 'app'], write: ['owner', 'app'] },
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    at: f.datetime({ required: true, label: 'Asked at' }),
  },
})

/** A person's saved AI prompts, Notion's Skills: run on a block from its menu. Only that person sees them. */
export const aiSkills = defineCollection({
  label: 'AI skills', titles: { de: 'KI-Fähigkeiten', pl: 'Umiejętności AI', nb: 'KI-ferdigheter' },
  classification: 'internal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', 'app'], write: ['owner', 'app'] },
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    name: f.string({ required: true, maxLength: 80, label: 'Name' }),
    prompt: f.text({ required: true, maxLength: 1_000, label: 'Prompt', description: 'What the model is asked to do with the text of the block.' }),
  },
})

export const AI_MODEL = 'anthropic/claude-sonnet-5.6'

export default defineApp({
  name: 'OpenPages',
  description: 'Pages in spaces, written together in a block editor, shared with people, teams or a link.',
  subtitle: 'Pages and spaces for your workspace',
  icon: 'document',
  color: 'blue',
  category: 'knowledge',
  collections: { pages, spaceMembers, spaceCards, revisions, links, attachments, assets, comments, reactions, suggestions, favorites, visits, follows, changes, mentions, reminders, edits, cells, relationCells, cellFiles, verifications, aiFills, views, viewPrefs, shortcuts, rowCopies, forms, responses, automations, imports, importItems, published, publications, webHolds, linkShares, settings, site, pageViews, aiCalls, aiSkills, pdfExports, workspaceExports, exportParts, updates, versionNames, viewerSettings, threadStates, commentFiles, emoji, siteLinks },
  services: ['ai', 'web', 'http', 'remoteFiles', 'mail'],
  connectors: ['http_api'],
  formats: { asks: ['knowledge@1'] },
  models: [AI_MODEL],
  site: { sitemaps: ['sitemap.xml'] },
  canvas: { frames: EMBED_FRAMES },
  tests: { shards: 4 },
})
