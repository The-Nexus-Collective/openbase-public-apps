import { useMemo } from 'react'
import { OpenBaseError, type InputOf, type RecordOf } from '@openbase/app-sdk'
import { useCollection } from '@openbase/app-sdk/react'
import app, { type artworks, type campaigns, type cards, type contacts, type elements, type photos, type sends } from '../openbase.app'
import type { UiStrings } from './i18n'

export type CardRow = RecordOf<typeof cards>
export type ArtworkRow = RecordOf<typeof artworks>
export type ElementRow = RecordOf<typeof elements>
export type PhotoRow = RecordOf<typeof photos>
export type SendRow = RecordOf<typeof sends>
export type CampaignRow = RecordOf<typeof campaigns>
export type ContactRow = RecordOf<typeof contacts>
export type CardPatch = Partial<InputOf<typeof cards>>
export type ElementPatch = Partial<InputOf<typeof elements>>
export type CampaignPatch = Partial<InputOf<typeof campaigns>>

/** One list of the person's cards for every screen, so opening a card reads it from the library's cache and stays live. */
export const CARDS_QUERY = { orderBy: { field: 'updatedAt', direction: 'desc' as const }, limit: 500 }
export const PEOPLE_QUERY = { orderBy: { field: 'name', direction: 'asc' as const }, limit: 1000 }
export const OCCASIONS_QUERY = { orderBy: { field: 'date', direction: 'asc' as const }, limit: 1000 }
export const CAMPAIGNS_QUERY = { orderBy: { field: 'createdAt', direction: 'desc' as const }, limit: 200 }
export const CONTACTS_QUERY = { orderBy: { field: 'lastName', direction: 'asc' as const }, limit: 5000 }

export function useArtworks(): Map<string, ArtworkRow> {
  const { items } = useCollection(app, 'artworks', { where: { status: 'ready' }, limit: 2000 })
  return useMemo(() => new Map(items.map((a) => [a.id, a])), [items])
}

export function errorText(t: UiStrings, err: unknown): string {
  if (err instanceof OpenBaseError && t.design.errors[err.code]) return t.design.errors[err.code]!
  return t.common.error
}

/** A share link from the app's public address, which only the canvas can read. */
export function linkOf(base: string | null, token: string): string {
  return `${base ?? '/'}k/${token}`
}
