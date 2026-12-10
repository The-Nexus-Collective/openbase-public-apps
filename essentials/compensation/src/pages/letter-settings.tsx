import { useEffect, useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, EmptyState, Form, Link, Section, Select, Stack, Switch, Table, Text } from '@openbase/app-sdk/ui'
import app, { LETTER_CATEGORIES } from '../../openbase.app'
import { PLACEHOLDERS } from '../../shared/letter-values'
import type { Key } from '../../shared/strings'
import { Help } from '../help'
import { attempt, useT } from '../i18n'

type Option = { id: string; name: string; roles: string[]; keys: string[]; unknown: string[] }
type Setting = { id: string; legalEntity: string; language: string; template: string | null; templateName: string | null; category: string; signForReceipt: boolean; gone: boolean }
type Options = { available: boolean; templates: Option[]; settings: Setting[]; entities: { ref: string; name: string }[]; languages: string[] }

const BASE = 'base'

/**
 * Settings: the reward letter per legal entity and language (Till, 2026-12-10). A template of the workspace's template
 * app, or Compensation's base letter; the personnel-file category; signing for receipt. Lists the values the app fills.
 */
export function LetterSettings() {
  const { t } = useT()
  const data = useReadAction<Options>(app, 'letterTemplateOptions', {}, { collections: ['letterTemplates'] })
  const [editing, setEditing] = useState<Setting | 'new' | null>(null)
  const d = data.data
  if (!d) return null
  const entityName = new Map(d.entities.map((e) => [e.ref, e.name]))
  const language = (code: string) => (code === 'any' ? t('anyLanguage') : t(`language_${code}` as Key))
  return (
    <Section
      title={t('lettersTitle')}
      description={t(d.available ? 'lettersHint' : 'lettersNoAppHint')}
      actions={
        <Stack direction="horizontal" gap="sm" align="center">
          <Help terms={['letter']} />
          {d.available ? <Button icon="add" onPress={() => setEditing('new')}>{t('addLetterTemplate')}</Button> : null}
        </Stack>
      }
    >
      <Stack gap="md">
        {d.settings.some((s) => s.gone) ? <Banner tone="warning" title={t('letterHintTitle')}>{t('letterHintGone')}</Banner> : null}
        {d.settings.length ? (
          <Table
            columns={[
              { key: 'entity', label: t('legalEntity') },
              { key: 'language', label: t('language'), width: 'sm' },
              { key: 'template', label: t('template') },
              { key: 'state', label: t('state'), type: 'badge', tones: { [t('templateGone')]: 'warning', [t('baseLetter')]: 'neutral', [t('templateInUse')]: 'success' } },
              { key: 'category', label: t('fileCategory') },
              { key: 'receipt', label: t('signForReceipt'), type: 'checkbox', width: 'sm' },
            ]}
            rows={d.settings.map((s) => ({
              id: s.id,
              entity: entityName.get(s.legalEntity) ?? '',
              language: language(s.language),
              template: s.templateName ?? t('baseLetter'),
              state: t(s.gone ? 'templateGone' : s.template ? 'templateInUse' : 'baseLetter'),
              category: t(s.category === 'other' ? 'fileKindOther' : (`fileKind_${s.category}` as Key)),
              receipt: s.signForReceipt,
            }))}
            onRowPress={(id) => setEditing(d.settings.find((s) => s.id === id) ?? null)}
          />
        ) : (
          <EmptyState icon="file-text" title={t('noLetterTemplatesTitle')} description={t('noLetterTemplatesHint')} />
        )}
        <Table
          caption={t('placeholdersTitle')}
          columns={[
            { key: 'key', label: t('placeholderKey') },
            { key: 'meaning', label: t('placeholderMeaning') },
          ]}
          rows={PLACEHOLDERS.map((k) => ({ id: k, key: k, meaning: t(`placeholder_${k.replace('.', '_')}` as Key) }))}
        />
      </Stack>
      <TemplateDialog editing={editing} options={d} onClose={() => setEditing(null)} />
    </Section>
  )
}

function TemplateDialog({ editing, options, onClose }: { editing: Setting | 'new' | null; options: Options; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveLetterTemplate')
  const empty = { legalEntity: options.entities[0]?.ref ?? '', language: 'any', template: BASE, category: 'correspondence', signForReceipt: false }
  const [form, setForm] = useState(empty)
  useEffect(() => {
    if (editing === 'new') setForm(empty)
    else if (editing) setForm({ legalEntity: editing.legalEntity, language: editing.language, template: editing.template ?? BASE, category: editing.category, signForReceipt: editing.signForReceipt })
    // Filled when another setting is opened.
  }, [editing === 'new' ? 'new' : (editing?.id ?? null)])
  if (!editing) return null
  const chosen = options.templates.find((x) => x.id === form.template)
  async function submit() {
    if (await attempt(t, () => save.run({ legalEntity: form.legalEntity, language: form.language, template: form.template === BASE ? null : form.template, category: form.category, signForReceipt: Boolean(chosen?.roles.length) && form.signForReceipt }))) onClose()
  }
  return (
    <Dialog
      open
      size="md"
      title={t('letterTemplateTitle')}
      description={t('letterTemplateHint')}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          <Button variant="secondary" onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" loading={save.loading} onPress={() => void submit()}>{t('save')}</Button>
        </Stack>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <Select label={t('legalEntity')} value={form.legalEntity} disabled={editing !== 'new'} options={options.entities.map((e) => ({ value: e.ref, label: e.name }))} onChange={(v) => setForm((f) => ({ ...f, legalEntity: v }))} />
          <Select label={t('language')} value={form.language} disabled={editing !== 'new'} options={[{ value: 'any', label: t('anyLanguage') }, ...options.languages.map((l) => ({ value: l, label: t(`language_${l}` as Key) }))]} onChange={(v) => setForm((f) => ({ ...f, language: v }))} />
          <Text tone="muted" size="sm">{t('languageHint')}</Text>
          <Select label={t('template')} value={form.template} options={[{ value: BASE, label: t('baseLetter') }, ...options.templates.map((x) => ({ value: x.id, label: x.name }))]} onChange={(v) => setForm((f) => ({ ...f, template: v }))} />
          {chosen?.unknown.length ? <Text tone="muted" size="sm">{t('unknownKeys', { keys: chosen.unknown.join(', ') })}</Text> : null}
          <Select label={t('fileCategory')} value={form.category} options={LETTER_CATEGORIES.map((c) => ({ value: c, label: t(c === 'other' ? 'fileKindOther' : (`fileKind_${c}` as Key)) }))} onChange={(v) => setForm((f) => ({ ...f, category: v }))} />
          <Switch label={t('signForReceipt')} description={t(chosen?.roles.length ? 'signForReceiptHint' : 'signForReceiptNoRole')} checked={Boolean(chosen?.roles.length) && form.signForReceipt} disabled={!chosen?.roles.length} onChange={(v) => setForm((f) => ({ ...f, signForReceipt: v }))} />
        </Stack>
      </Form>
    </Dialog>
  )
}

type Preview = { state: 'ready' | 'converting' | 'failed' | 'base' | 'templateGone' | 'noTemplateApp'; name: string; missing: string[]; unknown: string[]; link: string | null }

/** A preview of one letter from the chosen template, with the values it leaves empty, before making them all. */
export function LetterPreviewDialog({ open, cycle, onClose }: { open: boolean; cycle: string; onClose: () => void }) {
  const { t } = useT()
  const preview = useAction<Preview>(app, 'previewLetter')
  const [result, setResult] = useState<Preview | null>(null)
  useEffect(() => {
    setResult(null)
    if (open) void preview.run({ cycle }).then(setResult, () => setResult({ state: 'failed', name: '', missing: [], unknown: [], link: null }))
    // Asked again each time the dialog opens.
  }, [open, cycle])
  if (!open) return null
  return (
    <Dialog
      open
      size="md"
      title={t('previewLetter')}
      description={result?.name ? t('previewFor', { name: result.name }) : undefined}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          {result?.state === 'converting' ? <Button variant="secondary" loading={preview.loading} onPress={() => void preview.run({ cycle }).then(setResult)}>{t('askAgain')}</Button> : null}
          <Button variant="primary" onPress={onClose}>{t('close')}</Button>
        </Stack>
      }
    >
      <Stack gap="sm">
        {!result ? <Text tone="muted">{t('previewMaking')}</Text> : <Text>{t(`previewState_${result.state}` as Key)}</Text>}
        {result?.missing.length ? <Banner tone="warning" title={t('missingValuesTitle')}>{t('missingValuesHint', { keys: result.missing.join(', ') })}</Banner> : null}
        {result?.unknown.length ? <Text tone="muted" size="sm">{t('unknownKeys', { keys: result.unknown.join(', ') })}</Text> : null}
        {result?.link ? <Link href={result.link}>{t('openPreview')}</Link> : null}
      </Stack>
    </Dialog>
  )
}
