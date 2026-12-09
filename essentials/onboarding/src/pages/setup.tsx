import { useState, type ReactNode } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Banner, Button, Card, Checkbox, Dialog, Heading, EmptyState, FileField, FileLink, Page, PeopleField, Section, SegmentedControl, Select, Stack, Table, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { DEADLINE_UNITS, DEFAULT_REMINDERS, ITEM_TYPES, MAIL_MODES, type Deadline, type Item, type Mail, type Problem, type Reminders, type Responsible, type TemplateRule, type TemplateStep, type Texts } from '../../engine'
import { ANCHORS, DETAIL_FIELDS, EXTRA_ROLES, KINDS, LOCALES, WELCOME_CONTACTS, type WelcomeSection } from '../../shared/onboarding'
import { SIGN_DOCUMENTS } from '../../rules/onboarding'
import { problemKey, type Key } from '../../shared/strings'
import { setupChecklist, type ChecklistStep } from '../checklist'
import { Help } from '../help'
import { attempt, useAccess, useT } from '../i18n'
import { PreviewDialog } from './step'

type Lang = (typeof LOCALES)[number]

/** Which language the dialog's text fields edit; every text is kept per language (AGENTS.md, "Every language"). */
function LanguageSwitch({ value, onChange }: { value: Lang; onChange: (l: Lang) => void }) {
  const { t, language } = useT()
  return <SegmentedControl label={t('editLanguage')} value={value} onChange={(v) => onChange(v as Lang)} options={LOCALES.map((l) => ({ value: l, label: language(l) }))} />
}

const setText = (texts: Texts | undefined, lang: Lang, value: string): Texts => ({ ...(texts ?? {}), [lang]: value })

/** The setup check (§1.1): each finding in the reader's language, with the template it concerns. */
function Problems({ names }: { names: Map<string, string> }) {
  const { t, language } = useT()
  const res = useReadAction<{ problems: Problem[] }>(app, 'setupCheck', {}, { collections: ['templates', 'library', 'groups'] })
  const problems = res.data?.problems ?? []
  if (res.loading) return null
  if (!problems.length) return <Text tone="muted">{t('setupOk')}</Text>
  return (
    <Banner tone="warning" title={t('problems')}>
      <Stack gap="xs">
        {problems.map((p, i) => (
          <Text key={i}>
            {names.get(p.template ?? '') ?? ''}: {t(problemKey(p.code), { ...(p.data ?? {}), locale: p.locale ? language(p.locale) : '' })}
          </Text>
        ))}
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
  return <Select label={t('sender')} value={value ?? ''} options={[{ value: '', label: t('senderDefault') }, ...(senders.data?.items ?? []).map((m) => ({ value: m.id, label: `${m.name} <${m.address}>` }))]} onChange={(v) => onChange(v || null)} />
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
    <Section title={t('welcomeSections')}>
      <Stack gap="sm">
        <Checkbox label={`${t('section_account')} · ${t('sectionLocked')}`} checked disabled onChange={() => undefined} />
        {(['location', 'team', 'buddy'] as const).map((k) => (
          <Checkbox key={k} label={t(`section_${k}` as Key)} checked={has(k)} onChange={(on) => toggle(k, on)} />
        ))}
        {sections.map((s, i) =>
          s.kind !== 'custom' ? null : (
            <Stack key={i} direction="horizontal" gap="sm" align="end" wrap>
              <TextField label={t('sectionHeading')} value={s.heading?.[lang] ?? ''} onChange={(v) => setSection(i, { ...s, heading: setText(s.heading, lang, v) })} />
              <TextField label={t('sectionText')} multiline value={s.body?.[lang] ?? ''} onChange={(v) => setSection(i, { ...s, body: setText(s.body, lang, v) })} />
              <Select label={t('sectionContact')} value={s.contact ?? ''} options={[{ value: '', label: t('contactNone') }, ...WELCOME_CONTACTS.map((c) => ({ value: c, label: t(c === 'manager' ? 'role_manager' : c) }))]} onChange={(v) => setSection(i, { ...s, contact: (v || null) as WelcomeSection['contact'] })} />
              <Button variant="ghost" icon="trash" label={t('remove')} onPress={() => onChange({ ...mail, sections: sections.filter((_, j) => j !== i) })} />
            </Stack>
          ),
        )}
        <Button variant="secondary" icon="add" onPress={() => onChange({ ...mail, sections: [...sections, { kind: 'custom', heading: {}, body: {}, contact: null }] })}>{t('addSection')}</Button>
      </Stack>
    </Section>
  )
}

function StepDialog({ draft, onClose }: { draft: StepDraft; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveStep')
  const show = useAction<{ subject: string; text: string; html: string }>(app, 'previewWelcome')
  const [lang, setLang] = useState<Lang>('en')
  const [d, setD] = useState<StepDraft>(draft)
  const [preview, setPreview] = useState<{ subject: string; text: string; html: string } | null>(null)
  const isMail = d.kind === 'mail' || d.kind === 'welcome'
  const welcome = d.kind === 'welcome'
  const mail: WelcomeMail = d.mail ?? { mode: welcome ? 'manual' : 'onDue', subject: {}, body: {}, to: [{ role: 'person' }] }
  const setItem = (i: number, item: Item) => setD({ ...d, items: d.items.map((x, j) => (j === i ? item : x)) })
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
        {d.kind !== 'sign' && (
        <Section title={t('items')} description={t('itemsHint')}>
          <Stack gap="sm">
            {d.items.map((item, i) => (
              <Stack key={i} direction="horizontal" gap="sm" align="end" wrap>
                <Select label={t('itemType')} value={item.type} options={ITEM_TYPES.map((x) => ({ value: x, label: t(`item_${x}` as Key) }))} onChange={(type) => setItem(i, { ...item, type: type as Item['type'] })} />
                <TextField label={t('label')} value={item.label[lang] ?? ''} onChange={(v) => setItem(i, { ...item, label: setText(item.label, lang, v) })} />
                {item.type === 'choice' && <TextField label={t('options')} description={t('optionsHint')} value={(item.options ?? []).map((o) => o.label[lang] ?? '').join(', ')} onChange={(v) => setItem(i, { ...item, options: v.split(',').map((x, j) => ({ key: item.options?.[j]?.key ?? `o${j + 1}`, label: setText(item.options?.[j]?.label, lang, x.trim()) })) })} />}
                {item.type === 'text' && <TextField label={t('body')} multiline value={item.body?.[lang] ?? ''} onChange={(v) => setItem(i, { ...item, body: setText(item.body, lang, v) })} />}
                {item.type === 'document' && <DocumentFile step={d.id} item={item.key} />}
                {item.type === 'detail' && <DetailFields item={item} onChange={(target) => setItem(i, { ...item, target })} />}
                <Checkbox label={t('required')} checked={Boolean(item.required)} onChange={(required) => setItem(i, { ...item, required })} />
                <Button variant="ghost" icon="trash" label={t('remove')} onPress={() => setD({ ...d, items: d.items.filter((_, j) => j !== i) })} />
              </Stack>
            ))}
            <Button variant="secondary" icon="add" onPress={() => setD({ ...d, items: [...d.items, { key: `i${Date.now().toString(36)}`, type: 'checkbox', label: {} }] })}>{t('addItem')}</Button>
          </Stack>
        </Section>
        )}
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

function TemplateDialog({ draft, onClose }: { draft: TemplateDraft; onClose: () => void }) {
  const { t, tx } = useT()
  const save = useAction<{ problems: Problem[] }>(app, 'saveTemplate')
  const library = useCollection(app, 'library', { limit: 500 })
  const responsibles = useResponsibles()
  const [lang, setLang] = useState<Lang>('en')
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
          <TextField label={t('ruleCountry')} description={t('ruleCountryHint')} value={rule.country ?? ''} onChange={(v) => setD({ ...d, rules: v.trim() || rule.relationship ? [{ ...rule, country: v.trim().toUpperCase() || null }] : [] })} />
          <Select label={t('ruleRelationship')} value={rule.relationship ?? ''} options={[{ value: '', label: t('any') }, ...['employee', 'managing-director', 'apprentice', 'intern', 'working-student', 'contractor'].map((r) => ({ value: r, label: t(`rel_${r.replace('-', '_')}` as Key) }))]} onChange={(v) => setD({ ...d, rules: v || rule.country ? [{ ...rule, relationship: v || null }] : [] })} />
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
  const { t } = useT()
  const save = useAction(app, 'saveGroup')
  const [lang, setLang] = useState<Lang>('en')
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

type Packs = { items: { country: string; state: string; steps: number; added: boolean }[] }
type Scopes = { people: { id: string; name: string; legalEntities: string[] }[]; legalEntities: { ref: string; name: string }[] }

/** The country packs (O10) as one table: each country's legal steps, whether they are added and whether a lawyer reviewed them (CP1). */
function CountryPacks() {
  const { t, country } = useT()
  const res = useReadAction<Packs>(app, 'countryRules', {}, { collections: ['library'] })
  const seed = useAction(app, 'seedCountryPack')
  const items = res.data?.items ?? []
  const open = items.filter((i) => i.state === 'not-reviewed').map((i) => country(i.country))
  return (
    <Section title={t('seedPack')} description={t('seedPackHint')} actions={<Help terms={['legalSteps']} />}>
      <Stack gap="sm">
        {open.length > 0 && <Banner tone="warning">{t('rulesNotReviewed', { countries: open.join(', ') })}</Banner>}
        <Table
          columns={[
            { key: 'country', label: t('country') },
            { key: 'steps', label: t('stepsHeading'), width: 'sm' },
            { key: 'added', label: t('packAdded'), width: 'sm', type: 'badge', tones: { [t('yes')]: 'success', [t('no')]: 'neutral' } },
            { key: 'reviewed', label: t('packReviewed'), width: 'sm', type: 'badge', tones: { [t('yes')]: 'success', [t('no')]: 'warning' } },
          ]}
          rows={items.map((i) => ({ id: i.country, country: country(i.country), steps: String(i.steps), added: i.added ? t('yes') : t('no'), reviewed: i.state === 'not-reviewed' ? t('no') : t('yes') }))}
          rowActions={[{ id: 'add', label: t('addPack'), icon: 'add' }]}
          onRowAction={({ rowId }) => void attempt(t, () => seed.run({ country: rowId }))}
        />
      </Stack>
    </Section>
  )
}

/** The apps HR lets read the steps of onboardings as themselves (onboarding-step@1, O21); none by default. */
function StepReaders() {
  const { t } = useT()
  const res = useReadAction<{ items: { id: string; name: string; allowed: boolean }[] }>(app, 'stepReaderApps', {}, { collections: ['connections'] })
  const allow = useAction(app, 'allowStepReader')
  const apps = res.data?.items ?? []
  return (
    <Section title={t('stepReaders')} description={t('stepReadersHint')} actions={<Help terms={['stepReaders']} />}>
      {apps.length ? (
        <Stack gap="xs">
          {apps.map((a) => (
            <Checkbox key={a.id} label={a.name} checked={a.allowed} onChange={(on) => void attempt(t, () => allow.run({ app: a.id, allowed: on }))} />
          ))}
        </Stack>
      ) : (
        <Text tone="muted">{t('noStepReaders')}</Text>
      )}
    </Section>
  )
}

/** Holders of HR (onboarding) limited to some legal entities (OPEN-242), as one table with a column per legal entity. */
function HrScopes({ data }: { data: Scopes | null | undefined }) {
  const { t } = useT()
  const save = useAction(app, 'saveHrScope')
  const people = data?.people ?? []
  const entities = data?.legalEntities ?? []
  if (entities.length < 2 || !people.length) return null
  return (
    <Section title={t('hrScopes')} description={t('hrScopesHint')} actions={<Help terms={['hrScope']} />}>
      <Table
        columns={[{ key: 'name', label: t('person') }, ...entities.map((e) => ({ key: e.ref, label: e.name, width: 'sm' as const, type: 'checkbox' as const, editor: { type: 'checkbox' as const } }))]}
        rows={people.map((p) => ({ id: p.id, name: p.legalEntities.length ? p.name : `${p.name} · ${t('everyLegalEntity')}`, ...Object.fromEntries(entities.map((e) => [e.ref, p.legalEntities.includes(e.ref)])) }))}
        onCellChange={({ rowId, key, value }) => {
          const p = people.find((x) => x.id === rowId)
          if (p) void attempt(t, () => save.run({ person: p.id, legalEntities: value === true ? [...p.legalEntities, key] : p.legalEntities.filter((x) => x !== key) }))
        }}
      />
    </Section>
  )
}

/**
 * What HR sets up, in order, as HR Time shows it (Till, 2026-12-09): each step with when it is needed and when to skip
 * it, whether it is done, and the button that does it. Shown on Settings until HR marks the setup done; `finishSetup`
 * keeps that for everyone in HR.
 */
function SetupChecklist({ steps, actions }: { steps: ChecklistStep[]; actions: Partial<Record<ChecklistStep['key'], ReactNode>> }) {
  const { t } = useT()
  const finish = useAction(app, 'finishSetup')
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
            {s.done ? null : actions[s.key] ? <Stack direction="horizontal" gap="sm" wrap>{actions[s.key]}</Stack> : <Text tone="muted" size="sm">{t('setupBelow')}</Text>}
          </Stack>
        ))}
        <Stack direction="horizontal" justify="end">
          <Button variant="primary" icon="check" loading={finish.loading} onPress={() => void attempt(t, () => finish.run({ done: true }))}>
            {t('setupFinish')}
          </Button>
        </Stack>
      </Stack>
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

export function SetupPage() {
  const { t, tx, country } = useT()
  const { hr, loading } = useAccess()
  const templates = useCollection(app, 'templates', { limit: 200 })
  const library = useCollection(app, 'library', { limit: 500 })
  const groups = useCollection(app, 'groups', { limit: 200 })
  const packs = useReadAction<Packs>(app, 'countryRules', hr ? {} : null, { collections: ['library'] })
  const scopes = useReadAction<Scopes>(app, 'listHrScopes', hr ? {} : null, { collections: ['hrScopes'] })
  const check = useReadAction<{ problems: Problem[] }>(app, 'setupCheck', hr ? {} : null, { collections: ['templates', 'library', 'groups'] })
  const copy = useAction(app, 'copyTemplate')
  const archive = useAction(app, 'archiveTemplate')
  const apply = useAction<{ runs: number }>(app, 'applyTemplate')
  const examples = useAction(app, 'seedExamples')
  const seed = useAction(app, 'seedCountryPack')
  const [step, setStep] = useState<StepDraft | null>(null)
  const [template, setTemplate] = useState<TemplateDraft | null>(null)
  const [group, setGroup] = useState<{ id?: string; name: Texts; members: string[] } | null>(null)
  const setup = useCollection(app, 'setup', { limit: 1 })
  const finish = useAction(app, 'finishSetup')
  const setupDone = Boolean(setup.items[0]?.doneAt)
  if (!loading && !hr) return <Page title={t('setup')} icon="settings"><EmptyState icon="lock" title={t('notAllowed')} /></Page>
  const sorted = [...templates.items].sort((a, b) => a.position - b.position)
  const names = new Map(sorted.map((x) => [x.id, tx(x.name)]))
  const steps = setupChecklist({
    templates: templates.items.filter((x) => !x.archived && ((x.steps ?? []) as TemplateStep[]).length > 0).length,
    packs: packs.data?.items ?? [],
    groups: groups.items.length,
    legalEntities: scopes.data?.legalEntities.length ?? 0,
    scoped: (scopes.data?.people ?? []).some((p) => p.legalEntities.length > 0),
    problems: check.data?.problems.length ?? 0,
  })
  const ready = !setup.loading && !templates.loading && !groups.loading && Boolean(packs.data) && Boolean(scopes.data) && Boolean(check.data)
  const addExamples = <Button variant="secondary" icon="add" onPress={() => void attempt(t, () => examples.run({}))}>{t('addExamples')}</Button>
  const newTemplate = <Button variant="secondary" icon="add" onPress={() => setTemplate({ name: {}, rules: [], steps: [] })}>{t('newTemplate')}</Button>
  const newGroup = <Button variant="secondary" icon="add" onPress={() => setGroup({ name: {}, members: [] })}>{t('newGroup')}</Button>
  return (
    <Page
      title={t('setup')}
      subtitle={t('setupHint')}
      icon="settings"
      actions={setupDone ? <Button variant="ghost" icon="list" loading={finish.loading} onPress={() => void attempt(t, () => finish.run({ done: false }))}>{t('setupShow')}</Button> : undefined}
    >
      <Stack gap="lg">
        {ready && !setupDone && (
          <SetupChecklist
            steps={steps}
            actions={{
              template: <Stack direction="horizontal" gap="sm" wrap>{addExamples}{newTemplate}</Stack>,
              legal: (
                <Stack direction="horizontal" gap="sm" wrap>
                  {(packs.data?.items ?? []).map((p) => <Button key={p.country} variant="secondary" icon="add" onPress={() => void attempt(t, () => seed.run({ country: p.country }))}>{country(p.country)}</Button>)}
                </Stack>
              ),
              groups: newGroup,
            }}
          />
        )}
        <Problems names={names} />
        <Group title={t('groupTemplates')}>
          <Section title={t('templates')} description={t('templatesHint')} actions={<Stack direction="horizontal" gap="xs" align="center"><Help terms={['template']} />{addExamples}{newTemplate}</Stack>}>
            {sorted.length ? (
              <Table
                columns={[
                  { key: 'name', label: t('templates') },
                  { key: 'steps', label: t('stepsHeading') },
                  { key: 'rules', label: t('rules') },
                  { key: 'version', label: t('versionHeading'), width: 'sm' },
                ]}
                rows={sorted.map((x) => ({
                  id: x.id,
                  name: `${tx(x.name)}${x.archived ? ` · ${t('archived')}` : ''}`,
                  steps: t('steps', { count: ((x.steps ?? []) as TemplateStep[]).length }),
                  rules: ((x.rules ?? []) as TemplateRule[]).length ? ((x.rules ?? []) as TemplateRule[]).map((r) => Object.values(r).filter(Boolean).join(' · ')).join('; ') : t('noRules'),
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
                  if (actionId === 'edit') setTemplate({ id: x.id, name: (x.name ?? {}) as Texts, rules: (x.rules ?? []) as TemplateRule[], steps: (x.steps ?? []) as TemplateStep[], reminders: (x.reminders ?? undefined) as Reminders | undefined })
                  if (actionId === 'copy') void attempt(t, () => copy.run({ id: x.id }))
                  if (actionId === 'apply') void attempt(t, () => apply.run({ template: x.id }))
                  if (actionId === 'archive') void attempt(t, () => archive.run({ id: x.id, archived: !x.archived }))
                }}
              />
            ) : (
              <EmptyState icon="list" title={t('noTemplates')} description={t('noTemplatesHint')} />
            )}
          </Section>
          <CountryPacks />
          <Section title={t('library')} description={t('libraryHint')} actions={<Stack direction="horizontal" gap="xs" align="center"><Help terms={['step']} /><Button variant="secondary" icon="add" onPress={() => setStep({ kind: 'general', name: {}, items: [], mail: null })}>{t('newStep')}</Button></Stack>}>
            {library.items.length ? (
              <Table
                columns={[{ key: 'name', label: t('step') }, { key: 'kind', label: t('kind') }]}
                rows={library.items.map((x) => ({ id: x.id, name: `${tx(x.name)}${x.legal ? ` · ${x.legal}` : ''}${x.archived ? ` · ${t('archived')}` : ''}`, kind: t(`kind_${x.kind}` as Key) }))}
                onRowPress={(id) => {
                  const x = library.items.find((y) => y.id === id)
                  if (x && !x.legal) setStep({ id: x.id, kind: x.kind, name: (x.name ?? {}) as Texts, items: (x.items ?? []) as Item[], mail: (x.mail ?? null) as Mail | null })
                }}
              />
            ) : (
              <EmptyState icon="list" title={t('noSteps')} description={t('noStepsHint')} />
            )}
          </Section>
        </Group>
        <Group title={t('groupPeople')}>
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
          <HrScopes data={scopes.data} />
        </Group>
        <Group title={t('groupConnections')}>
          <StepReaders />
        </Group>
      </Stack>
      {step && <StepDialog draft={step} onClose={() => setStep(null)} />}
      {template && <TemplateDialog draft={template} onClose={() => setTemplate(null)} />}
      {group && <GroupDialog draft={group} onClose={() => setGroup(null)} />}
    </Page>
  )
}
