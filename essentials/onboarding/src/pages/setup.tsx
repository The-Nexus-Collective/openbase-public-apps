import { useState, type ReactNode } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Banner, Button, Card, Checkbox, Dialog, Heading, EmptyState, FileField, FileLink, Page, PeopleField, Section, SegmentedControl, Select, Stack, Table, Text, TextField, notify, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { DEADLINE_UNITS, DEFAULT_REMINDERS, ITEM_TYPES, MAIL_MODES, type Deadline, type Item, type Mail, type Problem, type Reminders, type Responsible, type TemplateRule, type TemplateStep, type Texts } from '../../engine'
import { ANCHORS, DETAIL_FIELDS, EXTRA_ROLES, KINDS, LOCALES, PLACEHOLDERS, WELCOME_CONTACTS, type WelcomeSection } from '../../shared/onboarding'
import { SIGN_DOCUMENTS } from '../../rules/onboarding'
import { problemKey, type Key } from '../../shared/strings'
import { setupChecklist, type ChecklistStep } from '../checklist'
import { Help, PeopleWhere, usePeopleReady } from '../help'
import { legalBasis, legalCountry } from '../legal'
import { ANY, picked } from '../select'
import { attempt, useAccess, useHrNames, useT } from '../i18n'
import { PreviewDialog } from './step'

type Lang = (typeof LOCALES)[number]

/** Which language the dialog's text fields edit; every text is kept per language (AGENTS.md, "Every language"). */
function LanguageSwitch({ value, onChange }: { value: Lang; onChange: (l: Lang) => void }) {
  const { t, language } = useT()
  return <SegmentedControl label={t('editLanguage')} value={value} onChange={(v) => onChange(v as Lang)} options={LOCALES.map((l) => ({ value: l, label: language(l) }))} />
}

const setText = (texts: Texts | undefined, lang: Lang, value: string): Texts => ({ ...(texts ?? {}), [lang]: value })

/** The language a dialog's text fields start in: the reader's, when the platform speaks it. */
const readerLang = (locale: string): Lang => ((LOCALES as readonly string[]).includes(locale.slice(0, 2)) ? (locale.slice(0, 2) as Lang) : 'en')

/**
 * The setup check (§1.1): each finding in the reader's language, with the template it concerns when it concerns one. A
 * legal step is named by its name, never by its code.
 */
function Problems({ names, legalNames }: { names: Map<string, string>; legalNames: Map<string, string> }) {
  const { t, language } = useT()
  const res = useReadAction<{ problems: Problem[] }>(app, 'setupCheck', {}, { collections: ['templates', 'library', 'groups'] })
  const problems = res.data?.problems ?? []
  if (res.loading) return null
  if (!problems.length) return <Text tone="muted">{t('setupOk')}</Text>
  return (
    <Banner tone="warning" title={t('problems')}>
      <Stack gap="xs">
        {problems.map((p, i) => {
          const code = typeof p.data?.code === 'string' ? p.data.code : null
          const data = { ...(p.data ?? {}), ...(code ? { code: legalNames.get(code) ?? t(legalBasis(code)) } : {}), locale: p.locale ? language(p.locale) : '' }
          const where = p.template ? names.get(p.template) : undefined
          const text = t(problemKey(p.code), data)
          return <Text key={i}>{where ? `${where}: ${text}` : text}</Text>
        })}
      </Stack>
    </Banner>
  )
}

type WelcomeMail = Mail & { sections?: WelcomeSection[] }

/** A document item's file in the library: HR adds it once the step is saved; each new run copies it (§2.1). */
/** The OpenSignature template a document-to-sign step uses and what the document is (O11); the country's form rule decides at sending. */
function SignTemplate({ value, what, onChange }: { value: string; what: string; onChange: (id: string, what: string) => void }) {
  const { t } = useT()
  const res = useReadAction<{ templates: { id: string; title: string }[]; available: boolean }>(app, 'signTemplates', {}, { collections: [] })
  if (res.data && !res.data.available) return <Banner tone="warning">{t('noSigningApp')}</Banner>
  return (
    <Stack gap="xs">
      <Select label={t('signTemplate')} value={value} options={(res.data?.templates ?? []).map((x) => ({ value: x.id, label: x.title }))} onChange={(id) => onChange(id, what)} />
      <Select label={t('signDocument')} value={what} options={SIGN_DOCUMENTS.map((x) => ({ value: x, label: t(x === 'other' ? 'signDocumentOther' : (`signDocument_${x}` as Key)) }))} onChange={(w) => onChange(value, w)} />
      <Text tone="muted">{t('signHint')}</Text>
    </Stack>
  )
}

function DocumentFile({ step, item }: { step?: string; item: string }) {
  const { t } = useT()
  const attach = useAction(app, 'attachLibraryFile')
  const files = useCollection(app, 'libraryFiles', { where: { step: step ?? '-', item }, limit: 1 })
  if (!step) return <Text tone="muted">{t('documentSaveFirst')}</Text>
  const had = files.items[0]
  return (
    <Stack gap="xs">
      {had?.file && <FileLink file={had.file} collection="libraryFiles" record={had.id} field="file" />}
      <FileField label={t('documentFile')} collection="libraryFiles" field="file" accept={['application/pdf', 'image/png', 'image/jpeg']} onChange={(file) => file && void attempt(t, () => attach.run({ step, item, file }))} />
    </Stack>
  )
}

/** The personal details a detail item waits for in HR Core; none: the person or HR ticks it (O4). */
function DetailFields({ item, onChange }: { item: Item; onChange: (target: string | undefined) => void }) {
  const { t } = useT()
  const [kind, list] = (item.target ?? '').split(':')
  const chosen = new Set(kind === 'personal-details' && list ? list.split(',') : [])
  const set = (field: string, on: boolean) => {
    const next = DETAIL_FIELDS.filter((f) => (f === field ? on : chosen.has(f)))
    onChange(next.length ? `personal-details:${next.join(',')}` : kind === 'payroll-data' ? item.target : undefined)
  }
  return (
    <Stack gap="xs">
      <Text weight="medium">{t('detailFields')}</Text>
      <Text tone="muted">{t('detailFieldsHint')}</Text>
      <Stack direction="horizontal" gap="sm" wrap>
        {DETAIL_FIELDS.map((f) => (
          <Checkbox key={f} label={t(`detail_${f}` as Key)} checked={chosen.has(f)} onChange={(on) => set(f, on)} />
        ))}
      </Stack>
    </Stack>
  )
}

/** Which shared mailbox a mail step is sent from; its signature is the mailbox's. */
function SenderSelect({ value, onChange }: { value: string | null | undefined; onChange: (from: string | null) => void }) {
  const { t } = useT()
  const senders = useReadAction<{ items: { id: string; name: string; address: string }[] }>(app, 'mailSenders', {}, { collections: [] })
  return <Select label={t('sender')} value={value ?? ANY} options={[{ value: ANY, label: t('senderDefault') }, ...(senders.data?.items ?? []).map((m) => ({ value: m.id, label: `${m.name} <${m.address}>` }))]} onChange={(v) => onChange(picked(v))} />
}
type StepDraft = { id?: string; kind: string; name: Texts; items: Item[]; mail: WelcomeMail | null }

/** A welcome's sections (§12.2): the account always, the location, team and buddy switched on or off, own sections with a contact. */
function WelcomeSections({ mail, lang, onChange }: { mail: WelcomeMail; lang: Lang; onChange: (m: WelcomeMail) => void }) {
  const { t } = useT()
  const sections = mail.sections ?? [{ kind: 'account' }]
  const has = (kind: WelcomeSection['kind']) => sections.some((s) => s.kind === kind)
  const toggle = (kind: WelcomeSection['kind'], on: boolean) => onChange({ ...mail, sections: on ? [...sections, { kind }] : sections.filter((s) => s.kind !== kind) })
  const setSection = (i: number, s: WelcomeSection) => onChange({ ...mail, sections: sections.map((x, j) => (j === i ? s : x)) })
  return (
    <Section title={t('welcomeSections')} description={t('welcomeSectionsHint')}>
      <Stack gap="sm">
        <Checkbox label={`${t('section_account')} · ${t('sectionLocked')}`} checked disabled onChange={() => undefined} />
        {(['location', 'team', 'buddy'] as const).map((k) => (
          <Checkbox key={k} label={t(`section_${k}` as Key)} checked={has(k)} onChange={(on) => toggle(k, on)} />
        ))}
        {sections.some((x) => x.kind === 'custom') && (
          <Table
            columns={[
              { key: 'heading', label: t('sectionHeading'), editor: { type: 'text' } },
              { key: 'body', label: t('sectionText'), editor: { type: 'text' } },
              { key: 'contact', label: t('sectionContact'), width: 'md', editor: { type: 'select', options: [{ value: '', label: t('contactNone') }, ...WELCOME_CONTACTS.map((c) => ({ value: c, label: t(c === 'manager' ? 'role_manager' : c) }))] } },
            ]}
            rows={sections.flatMap((x, i) => (x.kind === 'custom' ? [{ id: String(i), heading: x.heading?.[lang] ?? '', body: x.body?.[lang] ?? '', contact: x.contact ?? '' }] : []))}
            rowActions={[{ id: 'remove', label: t('remove'), icon: 'trash', tone: 'danger' }]}
            onRowAction={({ rowId }) => onChange({ ...mail, sections: sections.filter((_, j) => j !== Number(rowId)) })}
            onCellChange={({ rowId, key, value }) => {
              const i = Number(rowId)
              const x = sections[i]
              if (!x || typeof value !== 'string') return
              if (key === 'heading') setSection(i, { ...x, heading: setText(x.heading, lang, value) })
              if (key === 'body') setSection(i, { ...x, body: setText(x.body, lang, value) })
              if (key === 'contact') setSection(i, { ...x, contact: (value || null) as WelcomeSection['contact'] })
            }}
          />
        )}
        <Button variant="secondary" icon="add" onPress={() => onChange({ ...mail, sections: [...sections, { kind: 'custom', heading: {}, body: {}, contact: null }] })}>{t('addSection')}</Button>
      </Stack>
    </Section>
  )
}

/** What a step asks for, as one editable table; an item that needs more (options, a text, a file, fields) gets it below. */
function ItemsEditor({ items, lang, step, onChange }: { items: Item[]; lang: Lang; step?: string; onChange: (items: Item[]) => void }) {
  const { t } = useT()
  const setItem = (i: number, item: Item) => onChange(items.map((x, j) => (j === i ? item : x)))
  const move = (i: number, by: number) => {
    const next = [...items]
    const [x] = next.splice(i, 1)
    if (x) next.splice(Math.max(0, Math.min(next.length, i + by)), 0, x)
    onChange(next)
  }
  const more = (item: Item) => item.type === 'choice' || item.type === 'text' || item.type === 'document' || item.type === 'detail'
  return (
    <Section title={t('items')} description={t('itemsHint')}>
      <Stack gap="sm">
        {items.length > 0 && (
          <Table
            columns={[
              { key: 'type', label: t('itemType'), width: 'md', editor: { type: 'select', options: ITEM_TYPES.map((x) => ({ value: x, label: t(`item_${x}` as Key) })) } },
              { key: 'label', label: t('label'), editor: { type: 'text' } },
              { key: 'required', label: t('required'), width: 'sm', type: 'checkbox', editor: { type: 'checkbox' } },
            ]}
            rows={items.map((item) => ({ id: item.key, type: item.type, label: item.label[lang] ?? '', required: Boolean(item.required) }))}
            rowActions={[
              { id: 'up', label: t('moveUp'), icon: 'arrow-up' },
              { id: 'down', label: t('moveDown'), icon: 'arrow-down' },
              { id: 'remove', label: t('remove'), icon: 'trash', tone: 'danger' },
            ]}
            onRowAction={({ rowId, actionId }) => {
              const i = items.findIndex((x) => x.key === rowId)
              if (actionId === 'up') move(i, -1)
              if (actionId === 'down') move(i, 1)
              if (actionId === 'remove') onChange(items.filter((_, j) => j !== i))
            }}
            onCellChange={({ rowId, key, value }) => {
              const i = items.findIndex((x) => x.key === rowId)
              const item = items[i]
              if (!item) return
              if (key === 'type' && typeof value === 'string') setItem(i, { ...item, type: value as Item['type'] })
              if (key === 'label' && typeof value === 'string') setItem(i, { ...item, label: setText(item.label, lang, value) })
              if (key === 'required') setItem(i, { ...item, required: value === true })
            }}
          />
        )}
        {items.map((item, i) =>
          more(item) ? (
            <Stack key={item.key} gap="xs">
              <Text weight="medium">{t('itemMore', { item: item.label[lang] || t(`item_${item.type}` as Key) })}</Text>
              {item.type === 'choice' && <TextField label={t('options')} description={t('optionsHint')} value={(item.options ?? []).map((o) => o.label[lang] ?? '').join(', ')} onChange={(v) => setItem(i, { ...item, options: v.split(',').map((x, j) => ({ key: item.options?.[j]?.key ?? `o${j + 1}`, label: setText(item.options?.[j]?.label, lang, x.trim()) })) })} />}
              {item.type === 'text' && <TextField label={t('body')} multiline value={item.body?.[lang] ?? ''} onChange={(v) => setItem(i, { ...item, body: setText(item.body, lang, v) })} />}
              {item.type === 'document' && <DocumentFile step={step} item={item.key} />}
              {item.type === 'detail' && <DetailFields item={item} onChange={(target) => setItem(i, { ...item, target })} />}
            </Stack>
          ) : null,
        )}
        <Button variant="secondary" icon="add" onPress={() => onChange([...items, { key: `i${Date.now().toString(36)}`, type: 'checkbox', label: {} }])}>{t('addItem')}</Button>
      </Stack>
    </Section>
  )
}

function StepDialog({ draft, onClose }: { draft: StepDraft; onClose: () => void }) {
  const { t, locale } = useT()
  const save = useAction(app, 'saveStep')
  const show = useAction<{ subject: string; text: string; html: string }>(app, 'previewWelcome')
  const [lang, setLang] = useState<Lang>(readerLang(locale))
  const [d, setD] = useState<StepDraft>(draft)
  const [preview, setPreview] = useState<{ subject: string; text: string; html: string } | null>(null)
  const isMail = d.kind === 'mail' || d.kind === 'welcome'
  const welcome = d.kind === 'welcome'
  const mail: WelcomeMail = d.mail ?? { mode: welcome ? 'manual' : 'onDue', subject: {}, body: {}, to: [{ role: 'person' }] }
  return (
    <Dialog
      open
      size="lg"
      title={d.id ? t('editStep') : t('newStep')}
      onClose={onClose}
      actions={<Button variant="primary" onPress={() => void attempt(t, async () => { await save.run({ ...(d.id ? { id: d.id } : {}), kind: d.kind, name: d.name, items: d.kind === 'sign' ? d.items.map((i) => (i.key === 'template' || i.key === 'documentType' ? { ...i, label: d.name } : i)) : d.items, mail: isMail ? (welcome ? { ...mail, mode: 'manual', to: [{ role: 'person' }] } : mail) : null }); onClose() })}>{t('save')}</Button>}
    >
      <Stack gap="sm">
        <LanguageSwitch value={lang} onChange={setLang} />
        <Stack direction="horizontal" gap="xs" align="end">
          <Select label={t('kind')} value={d.kind} options={KINDS.filter((k) => k !== 'legal').map((k) => ({ value: k, label: t(`kind_${k}` as Key) }))} onChange={(kind) => setD({ ...d, kind })} />
          <Help terms={['kind']} />
        </Stack>
        <TextField label={t('name')} value={d.name[lang] ?? ''} onChange={(v) => setD({ ...d, name: setText(d.name, lang, v) })} />
        {isMail && (
          <>
            {!welcome && <Select label={t('mailMode')} value={mail.mode} options={MAIL_MODES.map((m) => ({ value: m, label: t(`mailMode_${m}` as Key) }))} onChange={(m) => setD({ ...d, mail: { ...mail, mode: m as Mail['mode'] } })} />}
            <TextField label={t('subject')} value={mail.subject[lang] ?? ''} onChange={(v) => setD({ ...d, mail: { ...mail, subject: setText(mail.subject, lang, v) } })} />
            <TextField label={t('body')} multiline description={t('placeholdersHint')} value={mail.body[lang] ?? ''} onChange={(v) => setD({ ...d, mail: { ...mail, body: setText(mail.body, lang, v) } })} />
            <Select
              label={t('insertPlaceholder')}
              placeholder={t('insertPlaceholderPick')}
              value=""
              options={PLACEHOLDERS.map((x) => ({ value: x, label: t(`placeholder_${x}` as Key) }))}
              onChange={(x) => x && setD({ ...d, mail: { ...mail, body: setText(mail.body, lang, `${(mail.body[lang] ?? '').trimEnd()} {{${x}}}`.trimStart()) } })}
            />
            {!welcome && <ResponsibleSelect label={t('recipients')} value={mail.to} onChange={(to) => setD({ ...d, mail: { ...mail, to } })} />}
            <SenderSelect value={mail.from} onChange={(from) => setD({ ...d, mail: { ...mail, from } })} />
            {welcome && <WelcomeSections mail={mail} lang={lang} onChange={(m) => setD({ ...d, mail: m })} />}
            {welcome && <Button variant="secondary" icon="eye" onPress={() => void attempt(t, async () => setPreview(await show.run({ mail: { ...mail, mode: 'manual', to: [{ role: 'person' }] }, language: lang })))}>{t('preview')}</Button>}
            {preview && <PreviewDialog preview={preview} onClose={() => setPreview(null)} />}
          </>
        )}
        {d.kind === 'sign' && (
          <SignTemplate
            value={d.items.find((i) => i.key === 'template')?.target ?? ''}
            what={d.items.find((i) => i.key === 'documentType')?.target ?? 'other'}
            onChange={(target, what) => setD({ ...d, items: [{ key: 'template', type: 'document', label: d.name, target }, { key: 'documentType', type: 'document', label: d.name, target: what }] })}
          />
        )}
        {d.kind !== 'sign' && <ItemsEditor items={d.items} lang={lang} step={d.id} onChange={(items) => setD({ ...d, items })} />}
      </Stack>
    </Dialog>
  )
}

/** Who a step can be given to, as one choice each: a role, a group, or HR. */
function useResponsibles() {
  const { t, tx } = useT()
  const groups = useCollection(app, 'groups', { limit: 200 })
  const encode = (r: Responsible) => (r.role === 'extra' ? `extra:${r.name}` : r.role === 'group' || r.role === 'team' || r.role === 'named' ? `${r.role}:${r.ref}` : r.role)
  const decode = (v: string): Responsible => {
    const [role, rest] = v.split(':') as [string, string | undefined]
    if (role === 'extra') return { role: 'extra', name: rest ?? '' }
    if (role === 'group') return { role: 'group', ref: rest ?? '' }
    return { role: role as 'person' | 'manager' | 'dottedLineManager' | 'hr' }
  }
  const options = [
    ...(['person', 'manager', 'dottedLineManager', 'hr'] as const).map((r) => ({ value: r, label: t(`role_${r}` as Key) })),
    ...EXTRA_ROLES.map((r) => ({ value: `extra:${r}`, label: t(r as Key) })),
    ...groups.items.map((g) => ({ value: `group:${g.id}`, label: tx(g.name) })),
  ]
  return { options, encode, decode }
}

/** Who a step is given to, as one choice. */
function ResponsibleSelect({ label, value, onChange }: { label: string; value: Responsible[]; onChange: (r: Responsible[]) => void }) {
  const { options, encode, decode } = useResponsibles()
  return <Select label={label} value={value[0] ? encode(value[0]) : ''} options={options} onChange={(v) => onChange([decode(v)])} />
}

type TemplateDraft = { id?: string; name: Texts; rules: TemplateRule[]; steps: TemplateStep[]; reminders?: Reminders }

function TemplateDialog({ draft, countries, onClose }: { draft: TemplateDraft; countries: string[]; onClose: () => void }) {
  const { t, tx, locale, country } = useT()
  const relName = useHrNames()
  const save = useAction<{ problems: Problem[] }>(app, 'saveTemplate')
  const library = useCollection(app, 'library', { limit: 500 })
  const responsibles = useResponsibles()
  const [lang, setLang] = useState<Lang>(readerLang(locale))
  const [d, setD] = useState<TemplateDraft>(draft)
  const setStep = (i: number, s: TemplateStep) => setD({ ...d, steps: d.steps.map((x, j) => (j === i ? s : x)) })
  const move = (i: number, by: number) => {
    const steps = [...d.steps]
    const [s] = steps.splice(i, 1)
    if (s) steps.splice(Math.max(0, Math.min(steps.length, i + by)), 0, s)
    setD({ ...d, steps })
  }
  const rule = d.rules[0] ?? {}
  return (
    <Dialog
      open
      size="xl"
      title={d.id ? t('editTemplate') : t('newTemplate')}
      onClose={onClose}
      actions={<Button variant="primary" onPress={() => void attempt(t, async () => { await save.run({ ...(d.id ? { id: d.id } : {}), name: d.name, rules: d.rules, steps: d.steps, reminders: d.reminders ?? DEFAULT_REMINDERS }); onClose() })}>{t('save')}</Button>}
    >
      <Stack gap="sm">
        <LanguageSwitch value={lang} onChange={setLang} />
        <TextField label={t('name')} value={d.name[lang] ?? ''} onChange={(v) => setD({ ...d, name: setText(d.name, lang, v) })} />
        <Stack direction="horizontal" gap="sm" wrap>
          <TextField label={t('reminderLead')} description={t('reminderLeadHint')} type="number" min="0" max="60" value={String((d.reminders ?? DEFAULT_REMINDERS).lead)} onChange={(v) => setD({ ...d, reminders: { ...(d.reminders ?? DEFAULT_REMINDERS), lead: Math.max(0, Math.min(60, Math.round(Number(v) || 0))) } })} />
          <TextField label={t('reminderEvery')} description={t('reminderEveryHint')} type="number" min="1" max="60" value={String((d.reminders ?? DEFAULT_REMINDERS).every)} onChange={(v) => setD({ ...d, reminders: { ...(d.reminders ?? DEFAULT_REMINDERS), every: Math.max(1, Math.min(60, Math.round(Number(v) || 1))) } })} />
          <Help terms={['reminders']} />
        </Stack>
        <Stack direction="horizontal" gap="sm" wrap>
          <Select
            label={t('ruleCountry')}
            searchable
            value={rule.country ?? ANY}
            options={[{ value: ANY, label: t('anyCountry') }, ...[...new Set([...countries, ...(rule.country ? [rule.country] : [])])].map((c) => ({ value: c, label: country(c) })).sort((a, b) => a.label.localeCompare(b.label, locale))]}
            onChange={(v) => setD({ ...d, rules: picked(v) || rule.relationship ? [{ ...rule, country: picked(v) }] : [] })}
          />
          <Select label={t('ruleRelationship')} value={rule.relationship ?? ANY} options={[{ value: ANY, label: t('any') }, ...['employee', 'managing-director', 'apprentice', 'intern', 'working-student', 'contractor'].map((r) => ({ value: r, label: relName('relationship', r, t(`rel_${r.replace('-', '_')}` as Key)) }))]} onChange={(v) => setD({ ...d, rules: picked(v) || rule.country ? [{ ...rule, relationship: picked(v) }] : [] })} />
          <Help terms={['rules']} />
        </Stack>
        <Section title={t('stepsHeading')} description={t('templateStepsHint')} actions={<Help terms={['responsible', 'deadline', 'blocksStart']} />}>
          <Stack gap="sm">
            {d.steps.length > 0 && (
              <Table
                columns={[
                  { key: 'step', label: t('step'), editor: { type: 'select', options: library.items.filter((x) => !x.archived || d.steps.some((s) => s.step === x.id)).map((x) => ({ value: x.id, label: tx(x.name) })) } },
                  { key: 'responsible', label: t('responsible'), editor: { type: 'select', options: responsibles.options } },
                  { key: 'offset', label: t('offset'), width: 'sm', type: 'number', editor: { type: 'number' } },
                  { key: 'unit', label: t('unit'), width: 'sm', editor: { type: 'select', options: DEADLINE_UNITS.map((u) => ({ value: u, label: t(`unit_${u}` as Key) })) } },
                  { key: 'anchor', label: t('anchor'), editor: { type: 'select', options: ANCHORS.map((a) => ({ value: a, label: t(`anchor_${a}` as Key) })) } },
                  { key: 'blocks', label: t('blocksStart'), width: 'sm', type: 'checkbox', editor: { type: 'checkbox' } },
                ]}
                rows={d.steps.map((s) => {
                  const dl = s.deadline as Extract<Deadline, { anchor: string }>
                  return { id: s.key, step: s.step, responsible: s.responsible[0] ? responsibles.encode(s.responsible[0]) : '', offset: dl.offset ?? 0, unit: dl.unit ?? 'days', anchor: dl.anchor ?? 'start', blocks: Boolean(s.blocks) }
                })}
                rowActions={[
                  { id: 'up', label: t('moveUp'), icon: 'arrow-up' },
                  { id: 'down', label: t('moveDown'), icon: 'arrow-down' },
                  { id: 'remove', label: t('remove'), icon: 'trash', tone: 'danger' },
                ]}
                onRowAction={({ rowId, actionId }) => {
                  const i = d.steps.findIndex((s) => s.key === rowId)
                  if (actionId === 'up') move(i, -1)
                  if (actionId === 'down') move(i, 1)
                  if (actionId === 'remove') setD({ ...d, steps: d.steps.filter((_, j) => j !== i) })
                }}
                onCellChange={({ rowId, key, value }) => {
                  const i = d.steps.findIndex((s) => s.key === rowId)
                  const s = d.steps[i]
                  if (!s) return
                  const dl = s.deadline as Extract<Deadline, { anchor: string }>
                  const deadline = { anchor: dl.anchor ?? 'start', unit: dl.unit ?? 'days', offset: dl.offset ?? 0 }
                  if (key === 'step' && typeof value === 'string') setStep(i, { ...s, step: value })
                  if (key === 'responsible' && typeof value === 'string') setStep(i, { ...s, responsible: [responsibles.decode(value)] })
                  if (key === 'offset') setStep(i, { ...s, deadline: { ...deadline, offset: Math.round(Number(value) || 0) } })
                  if (key === 'unit' && typeof value === 'string') setStep(i, { ...s, deadline: { ...deadline, unit: value as typeof dl.unit } })
                  if (key === 'anchor' && typeof value === 'string') setStep(i, { ...s, deadline: { ...deadline, anchor: value } })
                  if (key === 'blocks') setStep(i, { ...s, blocks: value === true })
                }}
              />
            )}
            <Button variant="secondary" icon="add" disabled={!library.items.length} onPress={() => setD({ ...d, steps: [...d.steps, { key: `s${Date.now().toString(36)}`, step: library.items[0]?.id ?? '', responsible: [{ role: 'hr' }], deadline: { anchor: 'start', offset: 0, unit: 'days' } }] })}>{t('addStep')}</Button>
          </Stack>
        </Section>
      </Stack>
    </Dialog>
  )
}

function GroupDialog({ draft, onClose }: { draft: { id?: string; name: Texts; members: string[] }; onClose: () => void }) {
  const { t, locale } = useT()
  const save = useAction(app, 'saveGroup')
  const [lang, setLang] = useState<Lang>(readerLang(locale))
  const [d, setD] = useState(draft)
  return (
    <Dialog open title={d.id ? t('editGroup') : t('newGroup')} onClose={onClose} actions={<Button variant="primary" onPress={() => void attempt(t, async () => { await save.run(d); onClose() })}>{t('save')}</Button>}>
      <Stack gap="sm">
        <LanguageSwitch value={lang} onChange={setLang} />
        <TextField label={t('name')} value={d.name[lang] ?? ''} onChange={(v) => setD({ ...d, name: setText(d.name, lang, v) })} />
        <PeopleField label={t('membersHeading')} description={t('groupMembersHint')} value={d.members} onChange={(members) => setD({ ...d, members })} />
      </Stack>
    </Dialog>
  )
}

type Pack = { country: string; state: string; asOf: string | null; added: boolean; template: string | null; steps: number; documents: string[] }
type Packs = { items: Pack[] }
type Scopes = { people: { id: string; name: string; legalEntities: string[] }[]; legalEntities: { ref: string; name: string; country: string | null }[] }

/** The button that creates a country's template, or brings it up to date once it exists. */
function CountryTemplateButton({ pack, onDone }: { pack: Pack; onDone: (country: string) => void }) {
  const { t, country } = useT()
  const seed = useAction(app, 'seedCountryPack')
  const run = async () => {
    await seed.run({ country: pack.country })
    onDone(pack.country)
  }
  return (
    <Button variant="secondary" icon={pack.template ? 'refresh' : 'add'} loading={seed.loading} onPress={() => void attempt(t, run)}>
      {t(pack.template ? 'countryTemplateUpdate' : 'countryTemplateCreate', { country: country(pack.country) })}
    </Button>
  )
}

/**
 * The templates a country pack makes (O10): the legal steps, the hand-overs and the document to sign, as one table
 * with what each template holds and the day the country's legal steps were last checked against their sources (CP1). Right after HR creates
 * one, it says what the template holds and opens it.
 */
function CountryTemplates({ data, names, created, onCreated, onOpen }: { data: Packs | null | undefined; names: Map<string, string>; created: string | null; onCreated: (country: string) => void; onOpen: (template: string) => void }) {
  const { t, country, date } = useT()
  const items = data?.items ?? []
  // The document's own name, not the picker's label with its form note ("Employment contract (paper in Poland)").
  const documents = (p: Pack) => (p.documents.length ? p.documents.map((d) => t(d === 'other' ? 'signDocumentOther' : (`countryDocument_${d}` as Key))).join(', ') : t('countryDocumentsNone'))
  const made = items.find((i) => i.country === created && i.template)
  return (
    <Section
      title={t('countryTemplate')}
      description={t('countryTemplateHint')}
      actions={
        <Stack direction="horizontal" gap="xs" align="center" wrap>
          <Help terms={['legalSteps']} />
          {items.map((p) => <CountryTemplateButton key={p.country} pack={p} onDone={onCreated} />)}
        </Stack>
      }
    >
      <Stack gap="sm">
        {made?.template && (
          <Banner tone="success" title={t('countryTemplateReady', { name: names.get(made.template) ?? '' })}>
            <Stack direction="horizontal" gap="sm" align="center" justify="between" wrap>
              <Text>{made.documents.length ? t('countryTemplateHoldsDocuments', { steps: t('steps', { count: made.steps }), documents: documents(made) }) : t('countryTemplateHolds', { steps: t('steps', { count: made.steps }) })}</Text>
              <Button variant="secondary" icon="edit" onPress={() => onOpen(made.template as string)}>{t('openTemplate')}</Button>
            </Stack>
          </Banner>
        )}
        <Table
          columns={[
            { key: 'country', label: t('country') },
            { key: 'template', label: t('templateHeading') },
            { key: 'steps', label: t('stepsHeading'), width: 'sm' },
            { key: 'documents', label: t('signDocumentsHeading'), wrap: true },
            { key: 'asOf', label: t('asOfHeading'), width: 'sm' },
          ]}
          rows={items.map((i) => ({
            id: i.country,
            country: country(i.country),
            template: i.template ? (names.get(i.template) ?? '') : t('countryTemplateMissing'),
            steps: t('steps', { count: i.steps }),
            documents: documents(i),
            asOf: i.asOf ? date(i.asOf) : '',
          }))}
          openRowLabel={t('openTemplate')}
          onRowPress={(id) => {
            const p = items.find((x) => x.country === id)
            if (p?.template) onOpen(p.template)
          }}
        />
        <Text size="sm" tone="muted">
          {t('rulesNotAdvice')}
        </Text>
      </Stack>
    </Section>
  )
}

type LegalView = { name: Texts; legal: string; items: Item[] }

/** A legal step, read-only: why it cannot be edited, how to adapt it, and a copy HR can change. */
function LegalStepDialog({ step, onCopy, onClose }: { step: LegalView; onCopy: () => void; onClose: () => void }) {
  const { t, tx } = useT()
  return (
    <Dialog
      open
      title={tx(step.name)}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm">
          <Button variant="ghost" onPress={onClose}>{t('close')}</Button>
          <Button variant="primary" icon="copy" onPress={onCopy}>{t('copyAsOwnStep')}</Button>
        </Stack>
      }
    >
      <Stack gap="sm">
        <Stack direction="horizontal" gap="sm" align="center" wrap>
          <Badge tone="info">{t('legalBadge', { country: legalCountry(step.legal) })}</Badge>
          <Text tone="muted">{`${t('legalBasisHeading')}: ${t(legalBasis(step.legal))}`}</Text>
        </Stack>
        <Text>{t('legalStepReadOnly')}</Text>
        <Text>{t('legalStepAdapt')}</Text>
      </Stack>
    </Dialog>
  )
}

type Readers = { items: { id: string; name: string; allowed: boolean }[] }

/** The apps HR lets read the steps of onboardings as themselves (onboarding-step@1, O21); none by default. */
function StepReaders({ data }: { data: Readers | null | undefined }) {
  const { t } = useT()
  const allow = useAction(app, 'allowStepReader')
  const apps = data?.items ?? []
  return (
    <Section title={t('stepReaders')} description={t('stepReadersHint')} actions={<Help terms={['stepReaders']} />}>
      {apps.length ? (
        <Stack gap="xs">
          {apps.map((a) => (
            <Checkbox key={a.id} label={a.name} checked={a.allowed} onChange={(on) => void attempt(t, () => allow.run({ app: a.id, allowed: on }))} />
          ))}
        </Stack>
      ) : (
        <EmptyState icon="apps" title={t('noStepReaders')} description={t('noStepReadersHint')} />
      )}
    </Section>
  )
}

/**
 * Holders of HR (onboarding) limited to some legal entities (OPEN-242), as one table with a column per legal entity.
 * With fewer than two legal entities it does not apply; with two or more and nobody holding the role, it says so.
 */
function HrScopes({ data }: { data: Scopes | null | undefined }) {
  const { t } = useT()
  const save = useAction(app, 'saveHrScope')
  const people = data?.people ?? []
  const entities = data?.legalEntities ?? []
  if (entities.length < 2) return null
  return (
    <Section title={t('hrScopes')} description={t('hrScopesHint')} actions={<Help terms={['hrScope']} />}>
      {people.length ? (
        <Table
          columns={[{ key: 'name', label: t('person') }, ...entities.map((e) => ({ key: e.ref, label: e.name, width: 'sm' as const, type: 'checkbox' as const, editor: { type: 'checkbox' as const } }))]}
          rows={people.map((p) => ({ id: p.id, name: p.legalEntities.length ? p.name : `${p.name} · ${t('everyLegalEntity')}`, ...Object.fromEntries(entities.map((e) => [e.ref, p.legalEntities.includes(e.ref)])) }))}
          onCellChange={({ rowId, key, value }) => {
            const p = people.find((x) => x.id === rowId)
            if (p) void attempt(t, () => save.run({ person: p.id, legalEntities: value === true ? [...p.legalEntities, key] : p.legalEntities.filter((x) => x !== key) }))
          }}
        />
      ) : (
        <EmptyState icon="users" title={t('noHrHolders')} description={t('noHrHoldersHint')} />
      )}
    </Section>
  )
}

/** The parts of Settings a checklist step opens on their own (`/setup/<part>`), as HR Time's checklist opens its pages. */
const PARTS = ['templates', 'country', 'groups', 'hrScopes', 'connections', 'check'] as const
type Part = (typeof PARTS)[number]
const PART_OF: Record<Exclude<ChecklistStep['key'], 'people'>, Part> = { template: 'templates', legal: 'country', groups: 'groups', hrScope: 'hrScopes', connections: 'connections', check: 'check' }

/**
 * What HR sets up, in order, as HR Time shows it (Till, 2026-12-09): each step with when it is needed and when to skip
 * it, whether it is done, and "Open", which shows that part of Settings on its own. Shown on Settings until HR marks the
 * setup done; `finishSetup` keeps that for everyone in HR. People in HR Core come first: onboardings start only for
 * hires HR Core records (the first tester of HR Leave set everything up and then saw nobody, 2026-12-18). That step is
 * done in HR Core, which no link reaches, so its "Open" says where.
 */
function SetupChecklist({ steps }: { steps: ChecklistStep[] }) {
  const { t } = useT()
  const navigate = useNavigate()
  const finish = useAction(app, 'finishSetup')
  const [where, setWhere] = useState(false)
  const count = steps.filter((s) => s.done).length
  return (
    <Card padding="lg">
      <Stack gap="md">
        <Stack direction="horizontal" align="center" justify="between" wrap>
          <Heading level={3}>{t('setupTitle')}</Heading>
          <Text tone="muted">{t('setupCount', { done: count, total: steps.length })}</Text>
        </Stack>
        <Text>{t('setupIntro')}</Text>
        {steps.map((s, i) => (
          <Stack key={s.key} direction="horizontal" align="start" justify="between" gap="md" wrap>
            <Stack gap="xs" grow>
              <Stack direction="horizontal" gap="sm" align="center" wrap>
                <Badge tone={s.done ? 'success' : 'neutral'}>{t(s.done ? 'setupDone' : 'setupOpenState')}</Badge>
                <Text weight="medium">{`${i + 1}. ${t(`check_${s.key}` as Key)}`}</Text>
              </Stack>
              <Text tone="muted" size="sm">{t(`check_${s.key}_need` as Key)}</Text>
              <Text tone="muted" size="sm">{t(`check_${s.key}_skip` as Key)}</Text>
            </Stack>
            <Button variant="secondary" size="sm" onPress={() => (s.key === 'people' ? setWhere(true) : navigate(`/setup/${PART_OF[s.key]}`))}>
              {t('setupOpen')}
            </Button>
          </Stack>
        ))}
        <Stack direction="horizontal" justify="end">
          <Button variant="primary" icon="check" loading={finish.loading} onPress={() => void attempt(t, () => finish.run({ done: true }))}>
            {t('setupFinish')}
          </Button>
        </Stack>
      </Stack>
      <PeopleWhere open={where} onClose={() => setWhere(false)} />
    </Card>
  )
}

/** A group of settings under one heading: the app's own first, connections to other apps last. */
function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Stack gap="md">
      <Text size="lg" weight="semibold">{title}</Text>
      {children}
    </Stack>
  )
}

export function SetupPage({ params }: { params?: Record<string, string> }) {
  const { t, tx, country } = useT()
  const relName = useHrNames()
  const navigate = useNavigate()
  const { hr, loading } = useAccess()
  const templates = useCollection(app, 'templates', { limit: 200 })
  const library = useCollection(app, 'library', { limit: 500 })
  const groups = useCollection(app, 'groups', { limit: 200 })
  const packs = useReadAction<Packs>(app, 'countryRules', hr ? {} : null, { collections: ['library', 'templates'] })
  const scopes = useReadAction<Scopes>(app, 'listHrScopes', hr ? {} : null, { collections: ['hrScopes'] })
  const check = useReadAction<{ problems: Problem[] }>(app, 'setupCheck', hr ? {} : null, { collections: ['templates', 'library', 'groups'] })
  const readers = useReadAction<Readers>(app, 'stepReaderApps', hr ? {} : null, { collections: ['connections'] })
  const people = usePeopleReady(hr)
  const copy = useAction(app, 'copyTemplate')
  const archive = useAction(app, 'archiveTemplate')
  const apply = useAction<{ runs: number }>(app, 'applyTemplate')
  const examples = useAction(app, 'seedExamples')
  const [step, setStep] = useState<StepDraft | null>(null)
  const [template, setTemplate] = useState<TemplateDraft | null>(null)
  const [group, setGroup] = useState<{ id?: string; name: Texts; members: string[] } | null>(null)
  const [legal, setLegal] = useState<LegalView | null>(null)
  const [created, setCreated] = useState<string | null>(null)
  const setup = useCollection(app, 'setup', { limit: 1 })
  const finish = useAction(app, 'finishSetup')
  const setupDone = Boolean(setup.items[0]?.doneAt)
  const part = (PARTS as readonly string[]).includes(params?.part ?? '') ? (params?.part as Part) : null
  if (!loading && !hr) return <Page title={t('setup')} icon="settings"><EmptyState icon="lock" title={t('notAllowed')} /></Page>
  const sorted = [...templates.items].sort((a, b) => a.position - b.position)
  const names = new Map(sorted.map((x) => [x.id, tx(x.name)]))
  const legalNames = new Map(library.items.filter((x) => x.legal).map((x) => [x.legal as string, tx(x.name)]))
  const steps = setupChecklist({
    people: people === true,
    templates: templates.items.filter((x) => !x.archived && ((x.steps ?? []) as TemplateStep[]).length > 0).length,
    packs: packs.data?.items ?? [],
    groups: groups.items.length,
    legalEntities: scopes.data?.legalEntities.length ?? 0,
    scoped: (scopes.data?.people ?? []).some((p) => p.legalEntities.length > 0),
    readers: (readers.data?.items ?? []).filter((a) => a.allowed).length,
    problems: check.data?.problems.length ?? 0,
  })
  const ready = !setup.loading && !templates.loading && !groups.loading && Boolean(packs.data) && Boolean(scopes.data) && Boolean(check.data) && Boolean(readers.data) && people !== null
  // The countries a template's rule can name: the legal entities' (HR Core), the countries with a template of their own, and any a rule names already.
  const countries = [...new Set([...(scopes.data?.legalEntities ?? []).map((e) => e.country), ...(packs.data?.items ?? []).map((p) => p.country), ...templates.items.flatMap((x) => ((x.rules ?? []) as TemplateRule[]).map((r) => r.country))].filter((c): c is string => typeof c === 'string' && /^[A-Z]{2}$/.test(c)))]
  const addExamples = <Button variant="secondary" icon="add" onPress={() => void attempt(t, () => examples.run({}))}>{t('addExamples')}</Button>
  const newTemplate = <Button variant="secondary" icon="add" onPress={() => setTemplate({ name: {}, rules: [], steps: [] })}>{t('newTemplate')}</Button>
  const newGroup = <Button variant="secondary" icon="add" onPress={() => setGroup({ name: {}, members: [] })}>{t('newGroup')}</Button>
  const openTemplate = (id: string) => {
    const x = templates.items.find((y) => y.id === id)
    if (x) setTemplate({ id: x.id, name: (x.name ?? {}) as Texts, rules: (x.rules ?? []) as TemplateRule[], steps: (x.steps ?? []) as TemplateStep[], reminders: (x.reminders ?? undefined) as Reminders | undefined })
  }
  const rules = (list: TemplateRule[]) => list.map((r) => [r.country ? country(r.country) : null, r.relationship ? relName('relationship', r.relationship, t(`rel_${r.relationship.replace('-', '_')}` as Key)) : null].filter(Boolean).join(' · ')).join('; ')
  const templatesSection = (
    <Section title={t('templates')} description={t('templatesHint')} actions={<Stack direction="horizontal" gap="xs" align="center"><Help terms={['template', 'version']} />{addExamples}{newTemplate}</Stack>}>
      {sorted.length ? (
        <Table
          columns={[
            { key: 'name', label: t('name') },
            { key: 'steps', label: t('stepsHeading') },
            { key: 'rules', label: t('rules') },
            { key: 'version', label: t('versionHeading'), width: 'sm' },
          ]}
          rows={sorted.map((x) => ({
            id: x.id,
            name: `${tx(x.name)}${x.archived ? ` · ${t('archived')}` : ''}`,
            steps: t('steps', { count: ((x.steps ?? []) as TemplateStep[]).length }),
            rules: ((x.rules ?? []) as TemplateRule[]).length ? rules((x.rules ?? []) as TemplateRule[]) : t('noRules'),
            version: t('version', { n: x.version }),
          }))}
          rowActions={[
            { id: 'edit', label: t('edit'), icon: 'edit' },
            { id: 'copy', label: t('copy'), icon: 'copy' },
            { id: 'apply', label: t('applyToRuns'), icon: 'refresh' },
            { id: 'archive', label: t('archive'), icon: 'archive' },
          ]}
          onRowAction={({ rowId, actionId }) => {
            const x = templates.items.find((y) => y.id === rowId)
            if (!x) return
            if (actionId === 'edit') openTemplate(x.id)
            if (actionId === 'copy') void attempt(t, () => copy.run({ id: x.id }))
            if (actionId === 'apply') void attempt(t, async () => { const out = await apply.run({ template: x.id }); void notify({ message: t('appliedResult', { count: out.runs }), tone: 'success' }) })
            if (actionId === 'archive') void attempt(t, () => archive.run({ id: x.id, archived: !x.archived }))
          }}
        />
      ) : (
        <EmptyState icon="list" title={t('noTemplates')} description={t('noTemplatesHint')} />
      )}
    </Section>
  )
  const countrySection = <CountryTemplates data={packs.data} names={names} created={created} onCreated={setCreated} onOpen={openTemplate} />
  const librarySection = (
    <Section title={t('library')} description={t('libraryHint')} actions={<Stack direction="horizontal" gap="xs" align="center"><Help terms={['step', 'legalSteps']} /><Button variant="secondary" icon="add" onPress={() => setStep({ kind: 'general', name: {}, items: [], mail: null })}>{t('newStep')}</Button></Stack>}>
      {library.items.length ? (
        <Table
          columns={[
            { key: 'name', label: t('step') },
            { key: 'basis', label: t('legalBasisHeading') },
            { key: 'kind', label: t('kind'), type: 'badge', tones: Object.fromEntries(['DE', 'PL'].map((c) => [t('legalBadge', { country: c }), 'info' as const])) },
          ]}
          rows={library.items.map((x) => ({
            id: x.id,
            name: `${tx(x.name)}${x.archived ? ` · ${t('archived')}` : ''}`,
            basis: x.legal ? t(legalBasis(x.legal)) : '',
            kind: x.legal ? t('legalBadge', { country: legalCountry(x.legal) }) : t(`kind_${x.kind}` as Key),
          }))}
          onRowPress={(id) => {
            const x = library.items.find((y) => y.id === id)
            if (!x) return
            if (x.legal) setLegal({ name: (x.name ?? {}) as Texts, legal: x.legal, items: (x.items ?? []) as Item[] })
            else setStep({ id: x.id, kind: x.kind, name: (x.name ?? {}) as Texts, items: (x.items ?? []) as Item[], mail: (x.mail ?? null) as Mail | null })
          }}
        />
      ) : (
        <EmptyState icon="list" title={t('noSteps')} description={t('noStepsHint')} />
      )}
    </Section>
  )
  const groupsSection = (
    <Section title={t('groups')} description={t('groupsHint')} actions={<Stack direction="horizontal" gap="xs" align="center"><Help terms={['group']} />{newGroup}</Stack>}>
      {groups.items.length ? (
        <Table
          columns={[{ key: 'name', label: t('group') }, { key: 'members', label: t('membersHeading') }]}
          rows={groups.items.map((x) => ({ id: x.id, name: tx(x.name), members: t('members', { count: (x.members ?? []).length }) }))}
          onRowPress={(id) => {
            const x = groups.items.find((y) => y.id === id)
            if (x) setGroup({ id: x.id, name: (x.name ?? {}) as Texts, members: x.members ?? [] })
          }}
        />
      ) : (
        <EmptyState icon="users" title={t('noGroups')} description={t('noGroupsHint')} />
      )}
    </Section>
  )
  const hrScopes = (scopes.data?.legalEntities.length ?? 0) > 1 ? <HrScopes data={scopes.data} /> : <EmptyState icon="users" title={t('hrScopes')} description={t('hrScopesOneEntity')} />
  const problems = <Problems names={names} legalNames={legalNames} />
  const parts: Record<Part, { title: Key; body: ReactNode }> = {
    templates: { title: 'templates', body: templatesSection },
    country: { title: 'countryTemplate', body: countrySection },
    groups: { title: 'groups', body: groupsSection },
    hrScopes: { title: 'hrScopes', body: hrScopes },
    connections: { title: 'stepReaders', body: <StepReaders data={readers.data} /> },
    check: { title: 'problems', body: <Section title={t('problems')} description={t('problemsHint')}>{problems}</Section> },
  }
  const dialogs = (
    <>
      {step && <StepDialog draft={step} onClose={() => setStep(null)} />}
      {template && <TemplateDialog draft={template} countries={countries} onClose={() => setTemplate(null)} />}
      {group && <GroupDialog draft={group} onClose={() => setGroup(null)} />}
      {legal && (
        <LegalStepDialog
          step={legal}
          onClose={() => setLegal(null)}
          onCopy={() => {
            setStep({ kind: 'general', name: legal.name, items: legal.items, mail: null })
            setLegal(null)
          }}
        />
      )}
    </>
  )
  if (part)
    return (
      <Page title={t(parts[part].title)} subtitle={t('setup')} icon="settings" actions={<Button variant="ghost" icon="arrow-left" onPress={() => navigate('/setup')}>{t('allSettings')}</Button>}>
        <Stack gap="lg">{parts[part].body}</Stack>
        {dialogs}
      </Page>
    )
  return (
    <Page
      title={t('setup')}
      subtitle={t('setupHint')}
      icon="settings"
      actions={setupDone ? <Button variant="ghost" icon="list" loading={finish.loading} onPress={() => void attempt(t, () => finish.run({ done: false }))}>{t('setupShow')}</Button> : undefined}
    >
      <Stack gap="lg">
        {ready && !setupDone && <SetupChecklist steps={steps} />}
        {problems}
        <Group title={t('groupTemplates')}>
          {templatesSection}
          {countrySection}
          {librarySection}
        </Group>
        <Group title={t('groupPeople')}>
          {groupsSection}
          <HrScopes data={scopes.data} />
        </Group>
        <Group title={t('groupConnections')}>
          <StepReaders data={readers.data} />
        </Group>
      </Stack>
      {dialogs}
    </Page>
  )
}
