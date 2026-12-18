import { useState, type ReactNode } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Banner, Button, Card, Checkbox, Dialog, Heading, EmptyState, Page, PeopleField, Section, SegmentedControl, Select, Stack, Table, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { DEADLINE_UNITS, ITEM_TYPES, MAIL_MODES, type Deadline, type Item, type Mail, type Problem, type Responsible, type TemplateRule, type TemplateStep, type Texts } from '../../engine'
import { ANCHORS, KINDS, LOCALES } from '../../shared/offboarding'
import { SIGN_DOCUMENTS } from '../../rules/offboarding'
import { problemKey, type Key } from '../../shared/strings'
import { setupChecklist, type ChecklistStep } from '../checklist'
import { Help, PeopleWhere, usePeopleReady } from '../help'
import { attempt, useAccess, useHrNames, useT } from '../i18n'
import { legalBasis, legalCountry } from '../legal'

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

type StepDraft = { id?: string; kind: string; name: Texts; items: Item[]; mail: Mail | null }

/** The OpenSignature template a document-to-sign step uses (O11); never for a dismissal or termination agreement (§ 623 BGB). */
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

function StepDialog({ draft, onClose }: { draft: StepDraft; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveStep')
  const [lang, setLang] = useState<Lang>('en')
  const [d, setD] = useState<StepDraft>(draft)
  const isMail = d.kind === 'mail'
  const mail: Mail = d.mail ?? { mode: 'onDue', subject: {}, body: {}, to: [{ role: 'person' }] }
  const setItem = (i: number, item: Item) => setD({ ...d, items: d.items.map((x, j) => (j === i ? item : x)) })
  return (
    <Dialog
      open
      size="lg"
      title={d.id ? t('editStep') : t('newStep')}
      onClose={onClose}
      actions={<Button variant="primary" onPress={() => void attempt(t, async () => { await save.run({ ...(d.id ? { id: d.id } : {}), kind: d.kind, name: d.name, items: d.kind === 'sign' ? d.items.map((i) => (i.key === 'template' || i.key === 'documentType' ? { ...i, label: d.name } : i)) : d.items, mail: isMail ? mail : null }); onClose() })}>{t('save')}</Button>}
    >
      <Stack gap="sm">
        <LanguageSwitch value={lang} onChange={setLang} />
        <Stack direction="horizontal" gap="xs" align="end">
          <Select label={t('kind')} value={d.kind} options={KINDS.filter((k) => k !== 'legal' && k !== 'document' && k !== 'reference').map((k) => ({ value: k, label: t(`kind_${k}` as Key) }))} onChange={(kind) => setD({ ...d, kind })} />
          <Help terms={['kind']} />
        </Stack>
        <TextField label={t('name')} value={d.name[lang] ?? ''} onChange={(v) => setD({ ...d, name: setText(d.name, lang, v) })} />
        {d.kind === 'sign' && (
          <SignTemplate
            value={d.items.find((i) => i.key === 'template')?.target ?? ''}
            what={d.items.find((i) => i.key === 'documentType')?.target ?? 'other'}
            onChange={(target, what) => setD({ ...d, items: [{ key: 'template', type: 'document', label: d.name, target }, { key: 'documentType', type: 'document', label: d.name, target: what }] })}
          />
        )}
        {isMail && (
          <>
            <Select label={t('mailMode')} value={mail.mode} options={MAIL_MODES.map((m) => ({ value: m, label: t(`mailMode_${m}` as Key) }))} onChange={(m) => setD({ ...d, mail: { ...mail, mode: m as Mail['mode'] } })} />
            <TextField label={t('subject')} value={mail.subject[lang] ?? ''} onChange={(v) => setD({ ...d, mail: { ...mail, subject: setText(mail.subject, lang, v) } })} />
            <TextField label={t('body')} multiline description={t('placeholdersHint')} value={mail.body[lang] ?? ''} onChange={(v) => setD({ ...d, mail: { ...mail, body: setText(mail.body, lang, v) } })} />
            <ResponsibleSelect label={t('recipients')} value={mail.to} onChange={(to) => setD({ ...d, mail: { ...mail, to } })} />
          </>
        )}
        <Section title={t('items')} description={t('itemsHint')}>
          <Stack gap="sm">
            {d.items.map((item, i) => (
              <Stack key={i} direction="horizontal" gap="sm" align="end" wrap>
                <Select label={t('itemType')} value={item.type} options={ITEM_TYPES.map((x) => ({ value: x, label: t(`item_${x}` as Key) }))} onChange={(type) => setItem(i, { ...item, type: type as Item['type'] })} />
                <TextField label={t('label')} value={item.label[lang] ?? ''} onChange={(v) => setItem(i, { ...item, label: setText(item.label, lang, v) })} />
                {item.type === 'choice' && <TextField label={t('options')} description={t('optionsHint')} value={(item.options ?? []).map((o) => o.label[lang] ?? '').join(', ')} onChange={(v) => setItem(i, { ...item, options: v.split(',').map((x, j) => ({ key: item.options?.[j]?.key ?? `o${j + 1}`, label: setText(item.options?.[j]?.label, lang, x.trim()) })) })} />}
                {item.type === 'text' && <TextField label={t('body')} multiline value={item.body?.[lang] ?? ''} onChange={(v) => setItem(i, { ...item, body: setText(item.body, lang, v) })} />}
                <Checkbox label={t('required')} checked={Boolean(item.required)} onChange={(required) => setItem(i, { ...item, required })} />
                <Button variant="ghost" icon="trash" label={t('remove')} onPress={() => setD({ ...d, items: d.items.filter((_, j) => j !== i) })} />
              </Stack>
            ))}
            <Button variant="secondary" icon="add" onPress={() => setD({ ...d, items: [...d.items, { key: `i${Date.now().toString(36)}`, type: 'checkbox', label: {} }] })}>{t('addItem')}</Button>
          </Stack>
        </Section>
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
    ...groups.items.map((g) => ({ value: `group:${g.id}`, label: tx(g.name) })),
  ]
  return { options, encode, decode }
}

/** Who a step is given to, as one choice. */
function ResponsibleSelect({ label, value, onChange }: { label: string; value: Responsible[]; onChange: (r: Responsible[]) => void }) {
  const { options, encode, decode } = useResponsibles()
  return <Select label={label} value={value[0] ? encode(value[0]) : ''} options={options} onChange={(v) => onChange([decode(v)])} />
}

type TemplateDraft = { id?: string; name: Texts; rules: TemplateRule[]; steps: TemplateStep[] }

function TemplateDialog({ draft, onClose }: { draft: TemplateDraft; onClose: () => void }) {
  const { t, tx } = useT()
  const relName = useHrNames()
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
      actions={<Button variant="primary" onPress={() => void attempt(t, async () => { await save.run({ ...(d.id ? { id: d.id } : {}), name: d.name, rules: d.rules, steps: d.steps }); onClose() })}>{t('save')}</Button>}
    >
      <Stack gap="sm">
        <LanguageSwitch value={lang} onChange={setLang} />
        <TextField label={t('name')} value={d.name[lang] ?? ''} onChange={(v) => setD({ ...d, name: setText(d.name, lang, v) })} />
        <Stack direction="horizontal" gap="sm" wrap>
          <TextField label={t('ruleCountry')} description={t('ruleCountryHint')} value={rule.country ?? ''} onChange={(v) => setD({ ...d, rules: v.trim() || rule.relationship ? [{ ...rule, country: v.trim().toUpperCase() || null }] : [] })} />
          <Select label={t('ruleRelationship')} value={rule.relationship ?? ''} options={[{ value: '', label: t('any') }, ...['employee', 'managing-director', 'apprentice', 'intern', 'working-student', 'contractor'].map((r) => ({ value: r, label: relName('relationship', r, t(`rel_${r.replace('-', '_')}` as Key)) }))]} onChange={(v) => setD({ ...d, rules: v || rule.country ? [{ ...rule, relationship: v || null }] : [] })} />
          <Help terms={['rules']} />
        </Stack>
        <Section title={t('stepsHeading')} description={t('templateStepsHint')} actions={<Help terms={['responsible', 'deadline', 'blocksDismissal']} />}>
          <Stack gap="sm">
            {d.steps.length > 0 && (
              <Table
                columns={[
                  { key: 'step', label: t('step'), editor: { type: 'select', options: library.items.filter((x) => !x.archived || d.steps.some((s) => s.step === x.id)).map((x) => ({ value: x.id, label: tx(x.name) })) } },
                  { key: 'responsible', label: t('responsible'), editor: { type: 'select', options: responsibles.options } },
                  { key: 'offset', label: t('offset'), width: 'sm', type: 'number', editor: { type: 'number' } },
                  { key: 'unit', label: t('unit'), width: 'sm', editor: { type: 'select', options: DEADLINE_UNITS.map((u) => ({ value: u, label: t(`unit_${u}` as Key) })) } },
                  { key: 'anchor', label: t('anchor'), editor: { type: 'select', options: ANCHORS.map((a) => ({ value: a, label: t(`anchor_${a}` as Key) })) } },
                  { key: 'blocks', label: t('blocksDismissal'), width: 'sm', type: 'checkbox', editor: { type: 'checkbox' } },
                ]}
                rows={d.steps.map((s) => {
                  const dl = s.deadline as Extract<Deadline, { anchor: string }>
                  return { id: s.key, step: s.step, responsible: s.responsible[0] ? responsibles.encode(s.responsible[0]) : '', offset: dl.offset ?? 0, unit: dl.unit ?? 'days', anchor: dl.anchor ?? 'exit', blocks: Boolean(s.blocks) }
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
                  const deadline = { anchor: dl.anchor ?? 'exit', unit: dl.unit ?? 'days', offset: dl.offset ?? 0 }
                  if (key === 'step' && typeof value === 'string') setStep(i, { ...s, step: value })
                  if (key === 'responsible' && typeof value === 'string') setStep(i, { ...s, responsible: [responsibles.decode(value)] })
                  if (key === 'offset') setStep(i, { ...s, deadline: { ...deadline, offset: Math.round(Number(value) || 0) } })
                  if (key === 'unit' && typeof value === 'string') setStep(i, { ...s, deadline: { ...deadline, unit: value as typeof dl.unit } })
                  if (key === 'anchor' && typeof value === 'string') setStep(i, { ...s, deadline: { ...deadline, anchor: value } })
                  if (key === 'blocks') setStep(i, { ...s, blocks: value === true })
                }}
              />
            )}
            <Button variant="secondary" icon="add" disabled={!library.items.length} onPress={() => setD({ ...d, steps: [...d.steps, { key: `s${Date.now().toString(36)}`, step: library.items[0]?.id ?? '', responsible: [{ role: 'hr' }], deadline: { anchor: 'exit', offset: 0, unit: 'days' } }] })}>{t('addStep')}</Button>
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

type Pack = { country: string; state: string; asOf: string | null; added: boolean; template: string | null; steps: number; documents: string[] }
type Packs = { items: Pack[] }
type Scopes = { people: { id: string; name: string; legalEntities: string[] }[]; legalEntities: { ref: string; name: string }[] }

/** The title of an exit document, from its kind (e.g. `pl.workCertificate`). */
const documentTitle = (kind: string) => `doc_${kind.replace(/[.-]/g, '_')}_title` as Key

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
 * The templates a country pack makes (O10): legal steps, hand-overs, the steps every exit has and the exit documents,
 * as one table with what each template holds and the day the country's legal steps were last checked against their sources (CP1). Right
 * after HR creates one, it says what the template holds and opens it.
 */
function CountryTemplates({ data, names, created, onCreated, onOpen }: { data: Packs | null | undefined; names: Map<string, string>; created: string | null; onCreated: (country: string) => void; onOpen: (template: string) => void }) {
  const { t, country, date } = useT()
  const items = data?.items ?? []
  const documents = (p: Pack) => p.documents.map((d) => t(documentTitle(d))).join(', ')
  const made = items.find((i) => i.country === created && i.template)
  return (
    <Section
      title={t('countryTemplate')}
      description={t('countryTemplateHint')}
      actions={
        <Stack direction="horizontal" gap="xs" align="center" wrap>
          <Help terms={['legalSteps', 'handover', 'exitDocument']} />
          {items.map((p) => <CountryTemplateButton key={p.country} pack={p} onDone={onCreated} />)}
        </Stack>
      }
    >
      <Stack gap="sm">
        {made?.template && (
          <Banner tone="success" title={t('countryTemplateReady', { name: names.get(made.template) ?? '' })}>
            <Stack direction="horizontal" gap="sm" align="center" justify="between" wrap>
              <Text>{t('countryTemplateHolds', { steps: t('steps', { count: made.steps }), documents: documents(made) })}</Text>
              <Button variant="secondary" icon="edit" onPress={() => onOpen(made.template as string)}>{t('openTemplate')}</Button>
            </Stack>
          </Banner>
        )}
        <Table
          columns={[
            { key: 'country', label: t('country') },
            { key: 'template', label: t('templateHeading') },
            { key: 'steps', label: t('stepsHeading'), width: 'sm' },
            { key: 'documents', label: t('exitDocumentsHeading'), wrap: true },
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

/** Holders of HR (offboarding) limited to some legal entities (OPEN-242), as one table with a column per legal entity. */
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
 * keeps that for everyone in HR. People in HR Core come first: offboardings start only for exits HR Core records (the
 * first tester of HR Leave set everything up and then saw nobody, 2026-12-18).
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

/** A group of settings under one heading. */
function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Stack gap="md">
      <Text size="lg" weight="semibold">{title}</Text>
      {children}
    </Stack>
  )
}

export function SetupPage() {
  const { t, tx } = useT()
  const { hr, loading } = useAccess()
  const templates = useCollection(app, 'templates', { limit: 200 })
  const library = useCollection(app, 'library', { limit: 500 })
  const groups = useCollection(app, 'groups', { limit: 200 })
  const packs = useReadAction<Packs>(app, 'countryRules', hr ? {} : null, { collections: ['library', 'templates'] })
  const scopes = useReadAction<Scopes>(app, 'listHrScopes', hr ? {} : null, { collections: ['hrScopes'] })
  const people = usePeopleReady(hr)
  const check = useReadAction<{ problems: Problem[] }>(app, 'setupCheck', hr ? {} : null, { collections: ['templates', 'library', 'groups'] })
  const copy = useAction(app, 'copyTemplate')
  const archive = useAction(app, 'archiveTemplate')
  const apply = useAction<{ runs: number }>(app, 'applyTemplate')
  const [step, setStep] = useState<StepDraft | null>(null)
  const [template, setTemplate] = useState<TemplateDraft | null>(null)
  const [group, setGroup] = useState<{ id?: string; name: Texts; members: string[] } | null>(null)
  const [legal, setLegal] = useState<LegalView | null>(null)
  const [created, setCreated] = useState<string | null>(null)
  const [where, setWhere] = useState(false)
  const setup = useCollection(app, 'setup', { limit: 1 })
  const finish = useAction(app, 'finishSetup')
  const setupDone = Boolean(setup.items[0]?.doneAt)
  if (!loading && !hr) return <Page title={t('setup')} icon="settings"><EmptyState icon="lock" title={t('notAllowed')} /></Page>
  const sorted = [...templates.items].sort((a, b) => a.position - b.position)
  const names = new Map(sorted.map((x) => [x.id, tx(x.name)]))
  const steps = setupChecklist({
    people: people === true,
    templates: templates.items.filter((x) => !x.archived && ((x.steps ?? []) as TemplateStep[]).length > 0).length,
    packs: packs.data?.items ?? [],
    groups: groups.items.length,
    legalEntities: scopes.data?.legalEntities.length ?? 0,
    scoped: (scopes.data?.people ?? []).some((p) => p.legalEntities.length > 0),
    problems: check.data?.problems.length ?? 0,
  })
  const ready = !setup.loading && !templates.loading && !groups.loading && Boolean(packs.data) && Boolean(scopes.data) && Boolean(check.data) && people !== null
  const addPacks = (
    <Stack direction="horizontal" gap="sm" wrap>
      {(packs.data?.items ?? []).map((p) => <CountryTemplateButton key={p.country} pack={p} onDone={setCreated} />)}
    </Stack>
  )
  const openTemplate = (id: string) => {
    const x = templates.items.find((y) => y.id === id)
    if (x) setTemplate({ id: x.id, name: (x.name ?? {}) as Texts, rules: (x.rules ?? []) as TemplateRule[], steps: (x.steps ?? []) as TemplateStep[] })
  }
  const newTemplate = <Button variant="secondary" icon="add" onPress={() => setTemplate({ name: {}, rules: [], steps: [] })}>{t('newTemplate')}</Button>
  const newGroup = <Button variant="secondary" icon="add" onPress={() => setGroup({ name: {}, members: [] })}>{t('newGroup')}</Button>
  // People are added in HR Core, which no link reaches: the step's button says where.
  const addPeople = <Button variant="secondary" icon="info" onPress={() => setWhere(true)}>{t('noPeopleHow')}</Button>
  return (
    <Page
      title={t('setup')}
      subtitle={t('setupHint')}
      icon="settings"
      actions={setupDone ? <Button variant="ghost" icon="list" loading={finish.loading} onPress={() => void attempt(t, () => finish.run({ done: false }))}>{t('setupShow')}</Button> : undefined}
    >
      <Stack gap="lg">
        {ready && !setupDone && <SetupChecklist steps={steps} actions={{ people: addPeople, template: <Stack direction="horizontal" gap="sm" wrap>{addPacks}{newTemplate}</Stack>, legal: addPacks, groups: newGroup }} />}
        <Problems names={names} />
        <Group title={t('groupTemplates')}>
          <Section title={t('templates')} description={t('templatesHint')} actions={<Stack direction="horizontal" gap="xs" align="center"><Help terms={['template']} />{newTemplate}</Stack>}>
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
                  if (actionId === 'edit') openTemplate(x.id)
                  if (actionId === 'copy') void attempt(t, () => copy.run({ id: x.id }))
                  if (actionId === 'apply') void attempt(t, () => apply.run({ template: x.id }))
                  if (actionId === 'archive') void attempt(t, () => archive.run({ id: x.id, archived: !x.archived }))
                }}
              />
            ) : (
              <EmptyState icon="list" title={t('noTemplates')} description={t('noTemplatesHint')} />
            )}
          </Section>
          <CountryTemplates data={packs.data} names={names} created={created} onCreated={setCreated} onOpen={openTemplate} />
          <Section title={t('library')} description={t('libraryHint')} actions={<Stack direction="horizontal" gap="xs" align="center"><Help terms={['step']} /><Button variant="secondary" icon="add" onPress={() => setStep({ kind: 'general', name: {}, items: [], mail: null })}>{t('newStep')}</Button></Stack>}>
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
      </Stack>
      {step && <StepDialog draft={step} onClose={() => setStep(null)} />}
      {template && <TemplateDialog draft={template} onClose={() => setTemplate(null)} />}
      {group && <GroupDialog draft={group} onClose={() => setGroup(null)} />}
      <PeopleWhere open={where} onClose={() => setWhere(false)} />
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
    </Page>
  )
}
