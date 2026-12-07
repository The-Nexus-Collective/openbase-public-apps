import type { LiveChange } from '@openbase/app-sdk/client'

const DATABASE_BLOCK = /\(\/pages\/[0-9A-Za-z-]{1,64} "(?:database|linked)"\)/
const DATE_MENTION = /@\d{4}-\d{2}-\d{2}/
const PERSON_MENTION = /\(person:([0-9a-fA-F-]{36})\)/g

export type Needs = { databases: boolean; dates: boolean }

export function needsOf(body: string): Needs {
  return { databases: DATABASE_BLOCK.test(body), dates: DATE_MENTION.test(body) }
}

export function othersVisiting(page: string, me: string | null) {
  return (change: LiveChange) => !change.record || (change.record.person !== me && change.record.page === page)
}

export function personMentions(body: string): string[] {
  return [...body.matchAll(PERSON_MENTION)].map((m) => m[1]!.toLowerCase())
}
