import { useState } from 'react'
import { useAction, useClient, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, Form, List, ListItem, Skeleton, Stack, Text, TextField, notify, saveFileDialog } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { attempt, useCompanyDay, usePersonDay } from '../hr'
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

/** One statement owed, or the employments whose changes up to a date HR records as given outside Openbase. */
export type OutsideTarget = { change: string } | { employments: string[] }

/**
 * HR records that statements owed were given outside Openbase, e.g. on paper
 * before the company used it: one change or request, or for setting up and
 * after an import every change of some employments up to a date. Kept apart
 * from a statement given in Openbase; who recorded it and when is kept.
 */
export function GivenOutsideDialog({ target, onClose }: { target: OutsideTarget | null; onClose: (closed?: number) => void }) {
  const { t } = useT()
  const one = useAction(app, 'markStatementGivenOutside')
  const many = useAction(app, 'markStatementsGivenOutside')
  // The company's day as the latest choice; HR Core checks each person's own day.
  const today = useCompanyDay()
  const [upTo, setUpTo] = useState(today)
  const [on, setOn] = useState('')
  if (!target) return null
  const bulk = 'employments' in target
  async function submit() {
    if (!target) return
    let closed = 1
    const ok = await attempt(async () => {
      if ('employments' in target) closed = ((await many.run({ employments: target.employments, upTo, ...(on ? { on } : {}) })) as { closed: number }).closed
      else await one.run({ change: target.change, ...(on ? { on } : {}) })
    })
    if (!ok) return
    void notify({ message: t('tc_outsideDone', { n: closed }), tone: 'success' })
    onClose(closed)
  }
  return (
    <Dialog
      open
      size="sm"
      title={bulk ? t('tc_outsideUpTo') : t('tc_outsideTitle')}
      description={bulk ? t('tc_outsideUpToHint') : t('tc_outsideHint')}
      onClose={() => onClose()}
      actions={
        <>
          <Button onPress={() => onClose()}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" disabled={bulk && !upTo} loading={one.loading || many.loading}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        {bulk ? <TextField label={t('tc_upTo')} type="date" value={upTo} max={today} onChange={setUpTo} required /> : null}
        <TextField label={t('tc_givenOn')} type="date" value={on} max={today} onChange={setOn} />
      </Form>
    </Dialog>
  )
}
