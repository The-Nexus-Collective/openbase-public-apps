import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { createElement, type ReactNode } from 'react'
import { ItemFilters } from '../../src/item-filters'
import { DEFAULT_SORT, NO_FILTER } from '../../src/listing'
import { textFor } from '../../src/strings'

vi.mock('@openbase/app-sdk/ui', () => ({
  Button: ({ children }: { children: ReactNode }) => createElement('button', null, children),
  Checkbox: () => null,
  Dialog: ({ open, title, description }: { open: boolean; title: string; description: string }) =>
    createElement('section', { 'aria-label': title, hidden: !open }, description),
  Menu: () => null,
  Select: () => null,
  Stack: ({ children }: { children: ReactNode }) => createElement('div', null, children),
  TextField: ({ label, description, value }: { label: string; description?: string; value: string }) =>
    createElement('input', { 'aria-label': label, 'aria-description': description, readOnly: true, value }),
}))

it.each([
  ['en', 'Search help'], ['de', 'Hilfe zur Suche'], ['pl', 'Pomoc wyszukiwania'], ['nb', 'Søkehjelp'],
] as const)('offers %s search syntax only in the initially closed help', (language, label) => {
  const t = textFor(language)
  const html = renderToStaticMarkup(createElement(ItemFilters, {
    filter: { ...NO_FILTER, query: 'example' }, onFilter: () => {}, categories: [], tags: [],
    sort: DEFAULT_SORT, onSort: () => {}, placeholder: t('searchVault'), t,
  }))
  expect(html).toContain(`<button>${label}</button>`)
  expect(html).toContain(`<section aria-label="${label}" hidden="">`)
  expect(html).toContain('value="example"')
  expect(html).not.toContain('aria-description')
  expect(html).toContain(t('searchFilters'))
})
