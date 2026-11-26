import { useMemo, useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, List, ListItem, Text, TextField, Tree, notify, useShellContext } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { TreeResult } from '../../server/index'
import type { PageInMessage, PageInProps } from '../canvas/page-in'
import { editorWordsFor } from '../canvas/words-editor'
import { useStrings } from '../i18n'
import { moveTargets } from './page-view'

type Asked = { block: string; title: string; body: string; query: string; to: string | null }

export function usePageIn() {
  const { locale } = useShellContext()
  const words = editorWordsFor(locale)
  const t = useStrings()
  const createPage = useAction<{ id: string; slug: string }>(app, 'createPage')
  const edit = useAction(app, 'editPage')
  const [asked, setAsked] = useState<Asked | null>(null)
  const [link, setLink] = useState<PageInProps['pageInLink']>(null)
  const tree = useReadAction<TreeResult>(app, 'tree', asked ? {} : null, { collections: ['pages'] })
  const nodes = tree.data?.nodes ?? []
  const query = asked?.query.trim().toLowerCase() ?? ''
  const matches = query ? nodes.filter((n) => n.kind !== 'database' && n.title.toLowerCase().includes(query)).slice(0, 30) : []

  const message = (m: { type: string }): boolean => {
    const own = m as PageInMessage
    if (own.type !== 'blockToPageIn') return false
    setAsked({ block: own.block, title: own.title, body: own.body, query: '', to: null })
    return true
  }

  const turn = async () => {
    if (!asked?.to) return
    const title = asked.title || t.untitled
    try {
      const made = await createPage.run({ parent: asked.to, title })
      if (asked.body.trim()) await edit.run({ id: made.id, body: asked.body })
      setLink({ block: asked.block, slug: made.slug, title, at: Date.now() })
      setAsked(null)
    } catch (err) {
      void notify(err instanceof Error && err.message ? err.message : words.failed)
    }
  }

  const dialog = (
    <Dialog
      open={asked !== null}
      title={words.turnIntoPageIn}
      onClose={() => setAsked(null)}
      actions={
        <>
          <Button variant="ghost" onPress={() => setAsked(null)}>
            {t.cancel}
          </Button>
          <Button variant="primary" disabled={!asked?.to} loading={createPage.loading || edit.loading} onPress={() => void turn()}>
            {words.turnIntoPageHere}
          </Button>
        </>
      }
    >
      {asked ? (
        <>
          <TextField label={t.searchPages} value={asked.query} onChange={(q) => setAsked({ ...asked, query: q, to: null })} />
          {query ? (
            matches.length ? (
              <List>
                {matches.map((n) => (
                  <ListItem key={n.id} icon={n.id === asked.to ? 'check' : 'document'} title={n.title || t.untitled} onPress={() => setAsked({ ...asked, to: n.id })} />
                ))}
              </List>
            ) : (
              <Text tone="muted">{t.noMatches}</Text>
            )
          ) : (
            <Tree label={words.turnIntoPageIn} items={moveTargets(nodes, '', t, tree.data?.own ?? null)} selected={asked.to ?? undefined} onSelect={(to) => setAsked({ ...asked, to })} />
          )}
        </>
      ) : null}
    </Dialog>
  )
  const props = useMemo<PageInProps>(() => ({ pageInLink: link }), [link])
  return { props, message, dialog }
}
