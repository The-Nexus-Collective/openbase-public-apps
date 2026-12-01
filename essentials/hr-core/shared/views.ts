/** The lists a saved view belongs to: the people list, or the documents across people. A view without one is the people list's. */
export const VIEW_LISTS = ['people', 'documents'] as const
export type ViewList = (typeof VIEW_LISTS)[number]

export const listOf = (view: { list?: string | null }): ViewList => (view.list === 'documents' ? 'documents' : 'people')
