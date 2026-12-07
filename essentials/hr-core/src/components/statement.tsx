import { useState } from 'react'
import { useAction, useClient, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, List, ListItem, Skeleton, Stack, Text, notify, saveFileDialog } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { attempt, usePersonDay } from '../hr'
import { useT } from '../i18n'
import { statementHtml, statementSections, statementTitle, type Statement } from '../statement'

type Category = { id: string; system: string | null; canAdd?: boolean }

/**
 * The written statement of the essential terms of one employment (§ 2
 * NachwG, or art. 29 § 3 KP for a Polish legal entity): what HR Core holds,
 * what is missing for a complete one, and the document to save or to file
 * into the personnel file, where the person confirms receiving it.
 */
export function StatementDialog({ open, employment, employee, onClose }: { open: boolean; employment: string; employee: string; onClose: () => void }) {
  const today = usePersonDay(employee)
  const { t, locale } = useT()
  const client = useClient(app)
  const { data, loading, error } = useReadAction<Statement>(app, 'essentialTerms', open ? { employment } : null, { collections: ['employments', 'workingTimes', 'payEntries', 'payComponents', 'legalEntities', 'locations'] })
  const categories = useReadAction<{ categories: Category[] }>(app, 'documentCategoryList', open ? {} : null, { collections: ['documentCategories'] })
  const addDocument = useAction(app, 'addDocument')
  const given = useAction(app, 'markStatementGiven')
  const [busy, setBusy] = useState(false)
  const contract = categories.data?.categories.find((c) => c.system === 'contract') ?? null
  const fileName = (s: Statement) => `${statementTitle(s, t)} ${s.employee.name} ${today}.html`.replace(/[\\/:*?"<>|]/g, '-')
  const blobOf = (s: Statement) => new Blob([statementHtml(s, t, locale)], { type: 'text/html;charset=utf-8' })

  async function save() {
    if (!data) return
    const target = await saveFileDialog({ name: fileName(data) })
    if (!target) return
    const ok = await attempt(() => client.files.save(blobOf(data), target))
    if (ok) void notify({ message: t('exportDone', { name: target.name }), tone: 'success' })
  }

  async function file() {
    if (!data || !contract) return
    setBusy(true)
    const ok = await attempt(async () => {
      const ref = await client.files.upload(blobOf(data), { collection: 'personnelDocuments', field: 'file', name: fileName(data) })
      await addDocument.run({ employee, category: contract.id, title: statementTitle(data, t), date: today, file: ref, acknowledge: true })
      // Filed, the statement owed for changed terms or a request is given.
      await given.run({ employment })
    })
    setBusy(false)
    if (ok) {
      void notify({ message: t('st_filed', { name: data.employee.name }), tone: 'success' })
      onClose()
    }
  }

  return (
    <Dialog
      open={open}
      size="lg"
      title={data ? statementTitle(data, t) : t('st_open')}
      description={t('st_hint')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button icon="download" disabled={!data} onPress={() => void save()}>
            {t('st_save')}
          </Button>
          <Button variant="primary" icon="file" disabled={!data || !contract} loading={busy} onPress={() => void file()}>
            {t('st_file')}
          </Button>
        </>
      }
    >
      {loading && !data ? (
        <Skeleton lines={8} />
      ) : !data ? (
        <Banner tone="danger">{error ? t('loadFailed') : t('st_none')}</Banner>
      ) : (
        <Stack gap="md">
          {data.missing.length ? (
            <Banner tone="warning" title={t('st_missing')}>
              {data.missing.map((m) => t(`st_missing_${m}` as never)).join(' · ')}
            </Banner>
          ) : null}
          <List>
            {statementSections(data, t, locale).map((x) => (
              <ListItem key={x.item} title={x.label} subtitle={x.lines.join(' · ') || '—'} icon={data.missing.includes(x.item) ? 'edit' : 'check'} />
            ))}
          </List>
          <Text tone="muted" size="sm">
            {data.form === 'kp' ? t('st_textFormKp') : t('st_textForm')}
          </Text>
        </Stack>
      )}
    </Dialog>
  )
}
