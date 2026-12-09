import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, EmptyState, Page, Section, Select, Stack, Table, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { CATEGORIES, GRADES, TEXT_LANGUAGES, type Category } from '../../shared/references'
import type { Key } from '../../shared/strings'
import { Help } from '../help'
import { attempt, useAccess, useT } from '../i18n'

type Module = { category: Category; grade: number; language: 'de' | 'en'; text: string; key?: string; id?: string; legalEntity?: string | null; archived?: boolean }

/** The text modules (O23): the pack's by category and grade, and HR's own, which win over them. HR (references) only. */
export function ModulesPage() {
  const { t, language } = useT()
  const { hr, loading } = useAccess()
  const res = useReadAction<{ pack: Module[]; own: Module[]; reviewed: boolean; version: string }>(app, 'listModules', hr ? {} : null, { collections: ['modules'] })
  const save = useAction(app, 'saveModule')
  const archive = useAction(app, 'archiveModule')
  const [lang, setLang] = useState<'de' | 'en'>('de')
  const [editing, setEditing] = useState<Module | null>(null)
  if (!loading && !hr) return <Page title={t('modules')} icon="settings"><EmptyState icon="lock" title={t('notAllowed')} /></Page>
  const own = (res.data?.own ?? []).filter((m) => !m.archived && m.language === lang)
  const rows = (res.data?.pack ?? []).filter((m) => m.language === lang).map((m) => {
    const mine = own.find((o) => o.category === m.category && o.grade === m.grade)
    return { id: `${m.category}-${m.grade}`, category: t(`category_${m.category}` as Key), grade: t(`grade_${m.grade}` as Key), text: mine?.text ?? m.text, from: mine ? t('ownModule') : t('packModule'), m, mine }
  })
  return (
    <Page title={t('modules')} subtitle={t('modulesHint')} icon="settings" actions={<Help terms={['modules', 'tone']} />}>
      <Stack gap="md">
        {res.data && !res.data.reviewed && <Banner tone="warning">{t('notReviewedByLawyer', { version: res.data.version })}</Banner>}
        <Select label={t('textLanguage')} value={lang} options={TEXT_LANGUAGES.map((l) => ({ value: l, label: language(l) }))} onChange={(v) => setLang(v as 'de' | 'en')} />
        <Section title={t('modules')} description={t('modulesTableHint')}>
          <Table
            columns={[{ key: 'category', label: t('category'), width: 'sm' }, { key: 'grade', label: t('grade'), width: 'sm' }, { key: 'text', label: t('text') }, { key: 'from', label: '', width: 'sm' }]}
            rows={rows.map(({ m: _m, mine: _x, ...r }) => r)}
            onRowPress={(id) => {
              const row = rows.find((r) => r.id === id)
              if (row) setEditing(row.mine ?? { ...row.m })
            }}
          />
        </Section>
        <Dialog
          open={editing !== null}
          title={t('ownModule')}
          onClose={() => setEditing(null)}
          actions={
            <Stack direction="horizontal" gap="sm">
              {editing?.id && <Button variant="ghost" onPress={() => void attempt(t, async () => { await archive.run({ id: editing.id, archived: true }); setEditing(null) })}>{t('usePack')}</Button>}
              <Button variant="primary" onPress={() => void attempt(t, async () => { if (editing) await save.run({ id: editing.id, category: editing.category, grade: editing.grade, language: editing.language, text: editing.text, legalEntity: editing.legalEntity ?? null }); setEditing(null) })}>{t('save')}</Button>
            </Stack>
          }
        >
          {editing && (
            <Stack gap="sm">
              <Select label={t('category')} value={editing.category} options={CATEGORIES.map((c) => ({ value: c, label: t(`category_${c}` as Key) }))} onChange={(c) => setEditing({ ...editing, category: c as Category })} />
              <Select label={t('grade')} value={String(editing.grade)} options={GRADES.map((g) => ({ value: String(g), label: t(`grade_${g}` as Key) }))} onChange={(g) => setEditing({ ...editing, grade: Number(g) })} />
              <TextField label={t('text')} multiline description={t('placeholdersHint')} value={editing.text} onChange={(text) => setEditing({ ...editing, text })} />
            </Stack>
          )}
        </Dialog>
      </Stack>
    </Page>
  )
}
