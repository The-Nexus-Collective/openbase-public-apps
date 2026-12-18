import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, Page, Section, Select, Stack, Table, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { GRADES, isGraded, SECTIONS, TEXT_LANGUAGES, type Section as SectionKey } from '../../shared/references'
import type { Key } from '../../shared/strings'
import { Help, usePeopleReady } from '../help'
import { attempt, useAccess, useT } from '../i18n'
import { SetupChecklist } from './setup-checklist'

type PackModule = { section: string; grade: number; language: 'de' | 'en'; kinds?: string[]; text: string; key: string }
type PackChoice = { section: string; id: string; language: 'de' | 'en'; text: string; kinds?: string[]; templates?: string[]; default?: boolean; key: string }
type OwnModule = { id: string; section: string; grade: number | null; language: 'de' | 'en'; text: string; legalEntity: string | null; archived: boolean }
type OwnSection = { id: string; name: string; after: SectionKey; legalEntity: string | null; archived: boolean }
type Modules = { pack: PackModule[]; choices: PackChoice[]; own: OwnModule[]; sections: OwnSection[]; asOf: string; version: string }
type Editing = { id?: string; section: string; grade: number | null; language: 'de' | 'en'; text: string; legalEntity: string }
type EditingSection = { id?: string; name: string; after: SectionKey; legalEntity: string }

/**
 * HR References' settings, HR only (OPEN-268): the setup checklist, the sections of a reference with HR's own, and
 * the text modules per section: the pack's and HR's own, for every legal entity or one.
 */
export function SettingsPage() {
  const { t, language, date } = useT()
  const { hr, loading } = useAccess()
  const res = useReadAction<Modules>(app, 'listModules', hr ? {} : null, { collections: ['modules', 'sections'] })
  const entities = useReadAction<{ items: { ref: string; name: string }[] }>(app, 'legalEntities', hr ? {} : null, { collections: [] })
  const scopes = useReadAction<Scopes>(app, 'listHrScopes', hr ? {} : null, { collections: ['hrScopes'] }).data
  // Limiting HR to legal entities only means something with several of them.
  const several = (scopes?.legalEntities.length ?? 0) > 1
  const setup = useCollection(app, 'setup', { limit: 1 })
  const done = Boolean(setup.items[0]?.doneAt)
  const people = usePeopleReady(hr && !setup.loading && !done)
  const finish = useAction(app, 'finishSetup')
  const save = useAction(app, 'saveModule')
  const archive = useAction(app, 'archiveModule')
  const saveSection = useAction(app, 'saveSection')
  const archiveSection = useAction(app, 'archiveSection')
  const [section, setSection] = useState<string>('opening')
  const [lang, setLang] = useState<'de' | 'en'>('de')
  const [editing, setEditing] = useState<Editing | null>(null)
  const [editingSection, setEditingSection] = useState<EditingSection | null>(null)
  if (!loading && !hr)
    return (
      <Page title={t('settings')} icon="settings">
        <EmptyState icon="lock" title={t('notAllowed')} />
      </Page>
    )
  const data = res.data
  const own = (data?.own ?? []).filter((m) => !m.archived)
  const ownSections = (data?.sections ?? []).filter((s) => !s.archived)
  const entityName = (ref: string | null) => (ref ? (entities.data?.items.find((e) => e.ref === ref)?.name ?? ref) : t('allLegalEntities'))
  const sectionName = (key: string) => ownSections.find((s) => s.id === key)?.name ?? t(`section_${key}` as Key)
  const order = SECTIONS.flatMap((key) => [{ key, own: null as OwnSection | null }, ...ownSections.filter((s) => s.after === key).map((s) => ({ key: s.id, own: s }))])
  const countIn = (key: string) => (data?.choices ?? []).filter((c) => c.section === key && c.language === lang).length + (data?.pack ?? []).filter((m) => m.section === key && m.language === lang).length + own.filter((m) => m.section === key && m.language === lang).length
  const graded = isGraded(section)
  const forWhom = (c: Pick<PackChoice, 'kinds' | 'templates'>) => [...(c.kinds ?? []).map((k) => t(`kind_${k}` as Key)), ...(c.templates ?? []).map((x) => t(`template_${x}` as Key))].join(' · ') || t('always')
  const rows = [
    ...(data?.pack ?? []).filter((m) => m.section === section && m.language === lang).map((m) => ({ id: `pack:${m.key}`, grade: t(`grade_${m.grade}` as Key), text: m.text, from: t('packModule'), for: forWhom(m), edit: { section, grade: m.grade, language: lang, text: m.text, legalEntity: '' } as Editing })),
    ...(data?.choices ?? []).filter((c) => c.section === section && c.language === lang).map((c) => ({ id: `pack:${c.key}`, grade: '', text: c.text, from: c.default ? `${t('packModule')} · ${t('defaultPicked')}` : t('packModule'), for: forWhom(c), edit: { section, grade: null, language: lang, text: c.text, legalEntity: '' } as Editing })),
    ...own.filter((m) => m.section === section && m.language === lang).map((m) => ({ id: `own:${m.id}`, grade: m.grade ? t(`grade_${m.grade}` as Key) : '', text: m.text, from: t('ownModule'), for: entityName(m.legalEntity), edit: { id: m.id, section: m.section, grade: m.grade, language: m.language, text: m.text, legalEntity: m.legalEntity ?? '' } as Editing })),
  ].sort((a, b) => a.grade.localeCompare(b.grade))
  const entityOptions = [{ value: '', label: t('allLegalEntities') }, ...(entities.data?.items ?? []).map((e) => ({ value: e.ref, label: e.name }))]
  return (
    <Page
      title={t('settings')}
      subtitle={t('settingsHint')}
      icon="settings"
      actions={
        <Stack direction="horizontal" gap="sm" align="center">
          <Help terms={['sections', 'modules', 'ownSections']} />
          {done && (
            <Button variant="ghost" icon="list-ordered" onPress={() => void attempt(t, () => finish.run({ done: false }))}>
              {t('setupShow')}
            </Button>
          )}
        </Stack>
      }
    >
      <Stack gap="md">
        {!setup.loading && !done && <SetupChecklist people={people} ownModules={own.length} ownSections={ownSections.length} scoped={several ? Boolean(scopes?.people.some((p) => p.legalEntities.length)) : null} />}
        <Section
          title={t('sectionsTitle')}
          description={t('sectionsHint')}
          actions={
            <Button variant="secondary" size="sm" icon="add" onPress={() => setEditingSection({ name: '', after: 'achievements', legalEntity: '' })}>
              {t('addSection')}
            </Button>
          }
        >
          <Table
            columns={[
              { key: 'name', label: t('section') },
              { key: 'how', label: t('sectionHow'), width: 'sm' },
              { key: 'hint', label: t('sectionWhat') },
              { key: 'count', label: t('modulesCount'), width: 'sm', type: 'number' },
            ]}
            rows={order.map(({ key, own: o }) => ({
              id: key,
              name: o ? `${o.name} (${entityName(o.legalEntity)})` : sectionName(key),
              how: isGraded(key) ? t('byGrade') : t('byChoice'),
              hint: o ? t('sectionHint_own') : t(`sectionHint_${key}` as Key),
              count: countIn(key),
            }))}
            activeRow={section}
            onRowPress={(id) => {
              const o = ownSections.find((s) => s.id === id)
              setSection(id)
              if (o) setEditingSection({ id: o.id, name: o.name, after: o.after, legalEntity: o.legalEntity ?? '' })
            }}
          />
        </Section>
        <Section
          title={t('modules')}
          description={t('modulesTableHint')}
          actions={
            <Stack direction="horizontal" gap="sm" align="center">
              <Help terms={['modules', 'tone']} />
              <Button variant="secondary" size="sm" icon="add" onPress={() => setEditing({ section, grade: graded ? 1 : null, language: lang, text: '', legalEntity: '' })}>
                {t('addModule')}
              </Button>
            </Stack>
          }
        >
          <Stack gap="sm">
            <Stack direction="horizontal" gap="sm" wrap>
              <Select label={t('section')} value={section} options={order.map(({ key, own: o }) => ({ value: key, label: o ? o.name : sectionName(key) }))} onChange={setSection} />
              <Select label={t('textLanguage')} value={lang} options={TEXT_LANGUAGES.map((l) => ({ value: l, label: language(l) }))} onChange={(v) => setLang(v as 'de' | 'en')} />
            </Stack>
            <Text tone="muted" size="sm">{graded ? t('modulesGradedHint') : t('modulesChoiceHint')}</Text>
            {rows.length ? (
              <Table
                columns={[
                  ...(graded ? [{ key: 'grade', label: t('grade'), width: 'sm' as const }] : []),
                  { key: 'text', label: t('text'), wrap: true },
                  { key: 'from', label: t('from'), width: 'md' as const },
                  { key: 'for', label: t('usedFor'), width: 'md' as const },
                ]}
                rows={rows.map(({ edit: _e, ...r }) => r)}
                onRowPress={(id) => {
                  const row = rows.find((r) => r.id === id)
                  if (row) setEditing(row.edit)
                }}
              />
            ) : (
              <EmptyState icon="file-text" title={t('noModules')} description={t('noModulesHint')} />
            )}
            {data && (
              <Stack gap="xs">
                <Text tone="muted" size="sm">
                  {t('packSource', { date: date(data.asOf) })}
                </Text>
                <Text tone="muted" size="sm">
                  {t('rulesNotAdvice')}
                </Text>
              </Stack>
            )}
          </Stack>
        </Section>
        {several && scopes && <HrScopes scopes={scopes} />}
      </Stack>
      <Dialog
        open={editing !== null}
        title={editing?.id ? t('editModule') : t('addModule')}
        onClose={() => setEditing(null)}
        actions={
          <Stack direction="horizontal" gap="sm">
            {editing?.id && (
              <Button variant="ghost" icon="archive" onPress={() => void attempt(t, async () => { await archive.run({ id: editing.id, archived: true }); setEditing(null) })}>
                {isGraded(editing.section) ? t('usePack') : t('archiveModule')}
              </Button>
            )}
            <Button
              variant="primary"
              disabled={!editing?.text.trim()}
              loading={save.loading}
              onPress={() =>
                void attempt(t, async () => {
                  if (editing) await save.run({ ...(editing.id ? { id: editing.id } : {}), section: editing.section, ...(isGraded(editing.section) ? { grade: editing.grade ?? 1 } : {}), language: editing.language, text: editing.text, legalEntity: editing.legalEntity || null })
                  setEditing(null)
                })
              }
            >
              {t('save')}
            </Button>
          </Stack>
        }
      >
        {editing && (
          <Stack gap="sm">
            {!editing.id && <Text tone="muted">{isGraded(editing.section) ? t('ownGradedHint') : t('ownChoiceHint')}</Text>}
            <Select label={t('section')} value={editing.section} options={order.map(({ key, own: o }) => ({ value: key, label: o ? o.name : sectionName(key) }))} onChange={(s) => setEditing({ ...editing, section: s, grade: isGraded(s) ? (editing.grade ?? 1) : null })} />
            {isGraded(editing.section) && <Select label={t('grade')} value={String(editing.grade ?? 1)} options={GRADES.map((g) => ({ value: String(g), label: t(`grade_${g}` as Key) }))} onChange={(g) => setEditing({ ...editing, grade: Number(g) })} />}
            <Select label={t('textLanguage')} value={editing.language} options={TEXT_LANGUAGES.map((l) => ({ value: l, label: language(l) }))} onChange={(l) => setEditing({ ...editing, language: l as 'de' | 'en' })} />
            <Select label={t('legalEntity')} value={editing.legalEntity} options={entityOptions} onChange={(legalEntity) => setEditing({ ...editing, legalEntity })} />
            <TextField label={t('text')} multiline description={t('placeholdersHint')} value={editing.text} onChange={(text) => setEditing({ ...editing, text })} />
          </Stack>
        )}
      </Dialog>
      <Dialog
        open={editingSection !== null}
        title={editingSection?.id ? t('editSection') : t('addSection')}
        onClose={() => setEditingSection(null)}
        actions={
          <Stack direction="horizontal" gap="sm">
            {editingSection?.id && (
              <Button variant="ghost" icon="archive" onPress={() => void attempt(t, async () => { await archiveSection.run({ id: editingSection.id, archived: true }); setSection('opening'); setEditingSection(null) })}>
                {t('archiveSection')}
              </Button>
            )}
            <Button
              variant="primary"
              disabled={!editingSection?.name.trim()}
              loading={saveSection.loading}
              onPress={() =>
                void attempt(t, async () => {
                  if (editingSection) {
                    const saved = await saveSection.run({ ...(editingSection.id ? { id: editingSection.id } : {}), name: editingSection.name, after: editingSection.after, legalEntity: editingSection.legalEntity || null })
                    if (saved && typeof (saved as { id?: unknown }).id === 'string') setSection((saved as { id: string }).id)
                  }
                  setEditingSection(null)
                })
              }
            >
              {t('save')}
            </Button>
          </Stack>
        }
      >
        {editingSection && (
          <Stack gap="sm">
            <Text tone="muted">{t('ownSectionHint')}</Text>
            <TextField label={t('sectionName')} value={editingSection.name} onChange={(name) => setEditingSection({ ...editingSection, name })} />
            <Select label={t('sectionAfter')} value={editingSection.after} options={SECTIONS.map((s) => ({ value: s, label: t(`section_${s}` as Key) }))} onChange={(after) => setEditingSection({ ...editingSection, after: after as SectionKey })} />
            <Select label={t('legalEntity')} value={editingSection.legalEntity} options={entityOptions} onChange={(legalEntity) => setEditingSection({ ...editingSection, legalEntity })} />
          </Stack>
        )}
      </Dialog>
    </Page>
  )
}

type Scopes = { people: { id: string; name: string; legalEntities: string[] }[]; legalEntities: { ref: string; name: string }[] }

/** Holders of HR (references) limited to some legal entities (OPEN-293): one row per person, one column per legal entity. */
function HrScopes({ scopes }: { scopes: Scopes }) {
  const { t } = useT()
  const save = useAction(app, 'saveHrScope')
  const { people, legalEntities: entities } = scopes
  return (
    <Section title={t('hrScopes')} description={t('hrScopesHint')} actions={<Help terms={['hrScopes']} />}>
      <Table
        columns={[{ key: 'name', label: t('person') }, ...entities.map((e, i) => ({ key: `e${i}`, label: e.name, width: 'sm' as const, type: 'checkbox' as const, editor: { type: 'checkbox' as const } }))]}
        rows={people.map((p) => ({ id: p.id, name: p.legalEntities.length ? p.name : `${p.name} · ${t('allLegalEntities')}`, ...Object.fromEntries(entities.map((e, i) => [`e${i}`, p.legalEntities.includes(e.ref)])) }))}
        onCellChange={(c) => {
          const p = people.find((x) => x.id === c.rowId)
          const e = entities[Number(c.key.slice(1))]
          if (!p || !e || typeof c.value !== 'boolean') return
          const next = c.value ? [...p.legalEntities, e.ref] : p.legalEntities.filter((x) => x !== e.ref)
          void attempt(t, () => save.run({ person: p.id, legalEntities: next }))
        }}
      />
    </Section>
  )
}
