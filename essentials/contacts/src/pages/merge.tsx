import { useMemo, useState } from 'react'
import { useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Card, EmptyState, List, ListItem, Page, Progress, Stack, Text, notify, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { DuplicateGroup } from '../../shared/contacts'
import { errorText, isConflict, refreshAll, subtitleOf } from '../contacts'
import { useT } from '../i18n'

type Stored = { book: string; uid: string; vcard: string }

const groupId = (g: DuplicateGroup) => g.rows.map((r) => r.key).sort().join('\n')

export function MergePage() {
  const { t } = useT()
  const navigate = useNavigate()
  const { user } = useMe(app)
  const r = useReadAction<{ items: DuplicateGroup[] }>(app, 'duplicates', {}, { collections: [] })
  const dismissedC = useCollection(app, 'dismissed', user ? { where: { person: user.id }, limit: 500 } : { limit: 500 })
  const source = useAction<{ items: Stored[] }>(app, 'source')
  const merge = useAction<{ book: string; uid: string }>(app, 'merge')
  const restore = useAction(app, 'restore')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<Set<string>>(new Set())

  const dismissed = useMemo(() => new Set(dismissedC.items.map((d) => d.group)), [dismissedC.items])
  const groups = (r.data?.items ?? []).filter((g) => !dismissed.has(groupId(g)) && !done.has(groupId(g)))

  async function mergeGroup(g: DuplicateGroup): Promise<{ saved: Stored[] }> {
    const refs = g.rows.map((x) => ({ book: x.book, uid: x.uid }))
    const saved = (await source.run({ items: refs })).items
    await merge.run({ items: refs })
    return { saved }
  }

  async function run(list: DuplicateGroup[]) {
    setBusy(list.length === 1 ? groupId(list[0]!) : 'all')
    setError(null)
    const saved: Stored[] = []
    let merged = 0
    try {
      for (const g of list) {
        saved.push(...(await mergeGroup(g)).saved)
        merged++
        setDone((d) => new Set([...d, groupId(g)]))
      }
    } catch (err) {
      setError(isConflict(err) ? t('conflict') : errorText(err))
    }
    setBusy(null)
    await refreshAll()
    await r.refresh().catch(() => undefined)
    if (!merged) return
    const answer = await notify({ message: merged === 1 ? t('merged') : t('mergedN', { n: merged }), action: t('undo') })
    if (answer !== 'action') return
    try {
      await restore.run({ items: saved })
      setDone(new Set())
      await refreshAll()
      await r.refresh()
      void notify(t('restored'))
    } catch (err) {
      void notify({ message: errorText(err), tone: 'danger' })
    }
  }

  async function dismiss(g: DuplicateGroup) {
    if (!user) return
    await dismissedC.insert({ person: user.id, group: groupId(g) })
  }

  return (
    <Page
      title={t('mergeTitle')}
      icon="layers"
      onRefresh={() => r.refresh()}
      actions={
        groups.length > 1 ? (
          <Button variant="primary" icon="layers" loading={busy === 'all'} disabled={busy !== null} onPress={() => void run(groups)}>
            {t('mergeAll')}
          </Button>
        ) : undefined
      }
    >
      <Stack gap="lg">
        {error && <Banner tone="danger">{error}</Banner>}
        {!r.data && r.loading ? (
          <Progress label={t('mergeTitle')} />
        ) : r.error && !r.data ? (
          <Banner tone="danger" title={t('errorTitle')}>
            {errorText(r.error)}
          </Banner>
        ) : !groups.length ? (
          <EmptyState icon="check" title={t('noDuplicates')} description={t('noDuplicatesHint')}>
            <Stack direction="horizontal" justify="center">
              <Button variant="secondary" onPress={() => navigate('/')}>
                {t('showContacts')}
              </Button>
            </Stack>
          </EmptyState>
        ) : (
          <>
            <Text tone="muted">{t('mergeHint')}</Text>
            {groups.map((g) => {
              const id = groupId(g)
              return (
                <Card key={id}>
                  <Stack gap="sm">
                    <Text size="sm" tone="muted" weight="semibold">
                      {t(g.reason === 'email' ? 'reason_email' : g.reason === 'phone' ? 'reason_phone' : 'reason_name')} · {g.rows.length}
                    </Text>
                    <List>
                      {g.rows.map((row) => (
                        <ListItem key={row.key} icon="user" title={row.name} subtitle={[subtitleOf(row), row.org].filter(Boolean).join(' · ') || undefined} onPress={() => navigate(`/c/${encodeURIComponent(row.book)}/${encodeURIComponent(row.uid)}`)} />
                      ))}
                    </List>
                    <Stack direction="horizontal" gap="sm" justify="end">
                      <Button variant="ghost" disabled={busy !== null} onPress={() => void dismiss(g)}>
                        {t('dismiss')}
                      </Button>
                      <Button variant="secondary" icon="layers" loading={busy === id} disabled={busy !== null} onPress={() => void run([g])}>
                        {t('mergeOne')}
                      </Button>
                    </Stack>
                  </Stack>
                </Card>
              )
            })}
          </>
        )}
      </Stack>
    </Page>
  )
}
