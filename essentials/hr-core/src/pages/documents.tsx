import { useEffect, useRef, useState } from 'react'
import { zipSync } from 'fflate'
import type { FileRef } from '@openbase/app-sdk'
import { useAction, useClient, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import { SendToSign, SentToSign } from '../components/send-to-sign'
import {
  Badge,
  Banner,
  Button,
  Dialog,
  EmptyState,
  FileField,
  FileLink,
  Form,
  List,
  ListItem,
  Menu,
  Page,
  Section,
  Select,
  Skeleton,
  Stack,
  Switch,
  Table,
  Tabs,
  Text,
  TextField,
  notify,
  saveFileDialog,
  useNavigate,
} from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { COPY_FORMS, DEFAULT_EXPIRY_NOTICE_DAYS, expiryNotices, FILE_PARTS, MAX_DOCUMENT_RETENTION_YEARS, PERSON_ACCESS, RETENTION_FROM, type CopyForm, type FilePart, type PersonAccess, type RetentionFrom, type SystemCategory } from '../../shared/documents'
import { DOK_LETTERS, DOK_OUTSIDE, kindCode, kindFits, kindOf, kindParts } from '../../shared/dok'
import { listOf } from '../../shared/views'
import { attempt, formatDate, useHr, usePeopleDays, usePersonDay, type Rec } from '../hr'
import { ViewNameDialog } from './people'
import { pluralKey, useT, type T } from '../i18n'
import { picked, shown } from '../select'

export type CategoryView = {
  id: string
  system: string | null
  name: string | null
  part?: FilePart | null
  person: PersonAccess
  managers: boolean
  health: boolean
  retentionYears: number | null
  retentionFrom: RetentionFrom
  archived: boolean
  position: number
  expiryNoticeDays: number
  canAdd?: boolean
}

export type DocumentView = {
  id: string
  employee: string
  category: string
  title: string
  date: string
  part?: FilePart | null
  kind?: string | null
  comment: string | null
  file: FileRef
  sha256: string
  addedBy: string | null
  source: 'hr' | 'person' | 'app'
  addedAt: string | null
  acknowledge: boolean
  acknowledgedAt: string | null
  keep: boolean
  keepReason: string | null
  validUntil: string | null
  toReview: boolean
  reviewedAt: string | null
  reviewedBy: string | null
  deleteFrom: string | null
  canChange?: boolean
  canRemove?: boolean
  canReview?: boolean
  name?: string
}

type PersonnelFile = { person: { id: string; name: string; former: boolean }; self: boolean; manage: boolean; parts?: boolean; categories: (CategoryView & { canAdd: boolean })[]; documents: (DocumentView & { canChange: boolean; canRemove: boolean; canReview: boolean })[] }

const FILE_COLLECTIONS = ['personnelDocuments', 'documentCategories'] as const

/** A system category reads in the person's language until HR names it. */
export function categoryName(t: T, c: Pick<CategoryView, 'system' | 'name'> | undefined): string {
  if (!c) return ''
  if (c.name) return c.name
  return c.system ? t(`category_${c.system}` as Parameters<T>[0]) : ''
}

/** A file name that keeps its extension and no characters a file system refuses. */
function safeName(text: string): string {
  return text.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').trim().slice(0, 120) || 'document'
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot) : ''
}

/** Whether a document's valid-until date has passed or falls within the category's notice period, as a badge. */
function ExpiryBadge({ validUntil, noticeDays, today }: { validUntil: string | null; noticeDays: number; today: string }) {
  const { t, locale } = useT()
  if (!validUntil) return null
  const day = today
  if (validUntil < day) return <Badge tone="danger">{t('expiredOn', { date: formatDate(validUntil, locale) })}</Badge>
  if (expiryNotices(validUntil, noticeDays).before <= day) return <Badge tone="warning">{t('expiresSoon', { date: formatDate(validUntil, locale) })}</Badge>
  return null
}

/** The documents of one person's file: per category, with adding, changing, deleting, confirming and downloading all of them. */
/** A cell of the index, quoted when it holds a separator, a quote or a line break. */
const csvCell = (v: string) => (/[;"\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)

export function PersonDocuments({ employee, account = null }: { employee: string; account?: string | null }) {
  const today = usePersonDay(employee)
  const { t, locale } = useT()
  const client = useClient(app)
  const { data, loading, error } = useReadAction<PersonnelFile>(app, 'personnelFile', { employee }, { collections: FILE_COLLECTIONS })
  const remove = useAction(app, 'removeDocument')
  const confirmRead = useAction(app, 'acknowledgeDocument')
  const review = useAction(app, 'reviewDocument')
  const [rejecting, setRejecting] = useState<DocumentView | null>(null)
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<DocumentView | null>(null)
  const [removing, setRemoving] = useState<DocumentView | null>(null)
  const [zipping, setZipping] = useState(false)
  const [exporting, setExporting] = useState(false)

  if (loading && !data) return <Skeleton lines={6} />
  if (!data) return <Banner tone="danger">{error ? t('loadFailed') : t('noDocuments')}</Banner>

  const addable = data.categories.filter((c) => c.canAdd)
  const byCategory = new Map(data.categories.map((c) => [c.id, c]))
  const kindOfDoc = (d: DocumentView) => kindOf(d, (byCategory.get(d.category)?.system ?? null) as SystemCategory | null)
  // A Polish file shows its parts A to E, then what lies outside them; other files go by category.
  const groups: { key: string; title: string; description?: string; docs: PersonnelFile['documents'] }[] = data.parts
    ? [...FILE_PARTS.map((p) => ({ key: p, title: t(`filePart_${p}`), docs: data.documents.filter((d) => d.part === p) })), { key: 'none', title: t('filePartNone'), docs: data.documents.filter((d) => !d.part) }].filter((g) => g.docs.length)
    : data.categories.map((c) => ({ key: c.id, title: categoryName(t, c), description: c.health ? t('healthData') : undefined, docs: data.documents.filter((d) => d.category === c.id) })).filter((g) => g.docs.length)

  async function downloadAll() {
    if (!data?.documents.length) return
    const target = await saveFileDialog({ name: `${safeName(`${t('personnelFile')} ${data.person.name}`)} ${today}.zip` })
    if (!target) return
    setZipping(true)
    const ok = await attempt(async () => {
      const entries: Record<string, Uint8Array> = {}
      // A Polish file goes out in its parts A to E, with an index of every document and its checksum ([DOK] § 9).
      const index: string[][] = [[t('filePart'), t('documentCategory'), t('documentTitle'), t('documentDate'), t('documentFile'), 'SHA-256']]
      for (const d of data.documents) {
        const bytes = new Uint8Array(await (await client.files.download(d.file.id)).arrayBuffer())
        const folder = data.parts ? safeName(d.part ? t(`filePart_${d.part}`) : t('filePartNone')) : safeName(categoryName(t, byCategory.get(d.category)))
        const base = `${folder}/${d.date} ${safeName(d.title)}`
        let name = `${base}${extensionOf(d.file.name)}`
        for (let i = 2; entries[name]; i++) name = `${base} (${i})${extensionOf(d.file.name)}`
        entries[name] = bytes
        if (data.parts) index.push([d.part ? d.part.toUpperCase() : '', categoryName(t, byCategory.get(d.category)), d.title, d.date, name, d.sha256])
      }
      if (data.parts) entries[`${safeName(t('documentIndex'))}.csv`] = new TextEncoder().encode(index.map((row) => row.map(csvCell).join(';')).join('\r\n'))
      await client.files.save(new Blob([zipSync(entries, { level: 0 })], { type: 'application/zip' }), target)
    })
    setZipping(false)
    if (ok) void notify({ message: t('exportDone', { name: target.name }), tone: 'success' })
  }

  const menuOf = (d: PersonnelFile['documents'][number]) => [
    ...(d.canChange ? [{ id: 'edit', label: t('edit'), icon: 'edit' as const }] : []),
    ...(d.canRemove && !d.keep ? [{ id: 'delete', label: t('delete'), icon: 'trash' as const, tone: 'danger' as const }] : []),
  ]

  return (
    <Stack gap="lg">
      <Text tone="muted">{data.manage ? t('documentsHintHr') : data.self ? t('documentsHintSelf') : t('documentsHintManager')}</Text>
      <Stack direction="horizontal" gap="sm" justify="end">
        {data.documents.length ? (
          <Button icon="download" loading={zipping} onPress={() => void downloadAll()}>
            {t('downloadAll')}
          </Button>
        ) : null}
        {data.manage && data.parts && data.documents.length ? <Button icon="file" onPress={() => setExporting(true)}>{t('dokExport')}</Button> : null}
        {data.manage && addable.length ? (
          <SendToSign employee={employee} personName={data.person.name} account={account} categories={addable.map((c) => ({ id: c.id, name: categoryName(t, c) }))} contractCategory={addable.find((c) => c.system === 'contract')?.id ?? null} />
        ) : null}
        {addable.length ? (
          <Button variant="primary" icon="add" onPress={() => setAdding(true)}>
            {t('addDocument')}
          </Button>
        ) : null}
      </Stack>
      {data.manage ? <SentToSign employee={employee} /> : null}
      {data.manage && data.parts ? <CopyRequests employee={employee} /> : null}
      {data.manage && data.parts ? <FileHolds employee={employee} /> : null}
      {groups.length ? (
        groups.map(({ key, title, description, docs }) => (
          <Section key={key} title={title} description={description}>
            <Stack gap="md">
              {docs.map((d) => (
                <Stack key={d.id} gap="xs">
                  <Stack direction="horizontal" gap="sm" align="center" justify="between">
                    <Stack gap="xs">
                      <Text weight="medium">{d.title}</Text>
                      <Text tone="muted" size="sm">
                        {[data.parts ? categoryName(t, byCategory.get(d.category)) : null, data.parts && kindOfDoc(d) ? dokKindLabel(t, kindOfDoc(d)!) : null, formatDate(d.date, locale), d.validUntil ? t('validUntilDate', { date: formatDate(d.validUntil, locale) }) : null, d.source === 'person' ? t('addedByPerson') : null, d.keep && d.keepReason ? t('keptBecause', { reason: d.keepReason }) : null, d.deleteFrom ? t('deleteFromDate', { date: formatDate(d.deleteFrom, locale) }) : null]
                          .filter(Boolean)
                          .join(' · ')}
                      </Text>
                    </Stack>
                    <Stack direction="horizontal" gap="sm" align="center">
                      {data.parts && data.manage && !kindOfDoc(d) ? <Badge tone="warning">{t('dokKindMissing')}</Badge> : null}
                      <ExpiryBadge today={today} validUntil={d.validUntil} noticeDays={byCategory.get(d.category)?.expiryNoticeDays ?? DEFAULT_EXPIRY_NOTICE_DAYS} />
                      {d.canReview ? (
                        <>
                          <Button size="sm" variant="primary" icon="check" loading={review.loading} onPress={() => void attempt(() => review.run({ document: d.id, accept: true }))}>
                            {t('acceptDocument')}
                          </Button>
                          <Button size="sm" onPress={() => setRejecting(d)}>
                            {t('rejectDocument')}
                          </Button>
                        </>
                      ) : d.toReview ? (
                        <Badge tone="neutral">{t('notReviewedYet')}</Badge>
                      ) : null}
                      {d.acknowledge ? (
                        d.acknowledgedAt ? (
                          <Badge tone="success">{t('readOn', { date: formatDate(d.acknowledgedAt.slice(0, 10), locale) })}</Badge>
                        ) : data.self ? (
                          <Button size="sm" variant="primary" icon="check" loading={confirmRead.loading} onPress={() => void attempt(() => confirmRead.run({ document: d.id }))}>
                            {t('confirmRead')}
                          </Button>
                        ) : (
                          <Badge tone="warning">{t('waitingForConfirmation')}</Badge>
                        )
                      ) : null}
                      {d.keep ? <Badge tone="info">{t('kept')}</Badge> : null}
                      {menuOf(d).length ? <Menu label={t('actions')} icon="more" items={menuOf(d)} onSelect={(id) => (id === 'edit' ? setEditing(d) : setRemoving(d))} /> : null}
                    </Stack>
                  </Stack>
                  <FileLink file={d.file} />
                  {d.comment ? <Text size="sm">{d.comment}</Text> : null}
                </Stack>
              ))}
            </Stack>
          </Section>
        ))
      ) : (
        <EmptyState icon="file" title={t('noDocuments')} description={addable.length ? t('noDocumentsHint') : undefined} />
      )}
      {adding ? <AddDocumentDialog employee={employee} categories={addable} manage={data.manage} parts={Boolean(data.parts)} onClose={() => setAdding(false)} /> : null}
      {rejecting ? <RejectDialog document={rejecting} onClose={() => setRejecting(null)} /> : null}
      {exporting ? <DokExportDialog employee={employee} personName={data.person.name} onClose={() => setExporting(false)} /> : null}
      {editing ? <EditDocumentDialog document={editing} categories={data.categories.filter((c) => c.canAdd || c.id === editing.category)} parts={Boolean(data.parts)} onClose={() => setEditing(null)} /> : null}
      <Dialog
        open={removing !== null}
        size="sm"
        title={t('deleteDocument')}
        onClose={() => setRemoving(null)}
        actions={
          <Stack direction="horizontal" gap="sm" justify="end">
            <Button onPress={() => setRemoving(null)}>{t('cancel')}</Button>
            <Button variant="danger" loading={remove.loading} onPress={() => void attempt(() => remove.run({ document: removing!.id })).then((ok) => (ok ? setRemoving(null) : undefined))}>
              {t('delete')}
            </Button>
          </Stack>
        }
      >
        <Text>{t('deleteDocumentConfirm', { title: removing?.title ?? '' })}</Text>
      </Dialog>
    </Stack>
  )
}

function RejectDialog({ document: d, onClose }: { document: DocumentView; onClose: () => void }) {
  const { t } = useT()
  const review = useAction(app, 'reviewDocument')
  const [reason, setReason] = useState('')
  async function submit() {
    if (!reason.trim()) return
    const ok = await attempt(() => review.run({ document: d.id, accept: false, reason: reason.trim() }))
    if (ok) onClose()
  }
  return (
    <Dialog
      open
      size="sm"
      title={t('rejectDocumentTitle')}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="danger" disabled={!reason.trim()} loading={review.loading} onPress={() => void submit()}>
            {t('rejectDocument')}
          </Button>
        </Stack>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <Text>{t('rejectDocumentHint', { title: d.title })}</Text>
          <TextField label={t('rejectReason')} required multiline value={reason} onChange={setReason} />
        </Stack>
      </Form>
    </Dialog>
  )
}

/** The part of a Polish file a document goes to; empty: the category's default (`fallback`), or outside the parts. */
type CopyRequestView = { id: string; receivedOn: string; dueOn: string; requester: string | null; parts: string[]; form: CopyForm | null; givenOn: string | null; note: string | null }

/** Requests for a copy of a Polish file (OP34): due 30 days after they came in, open until HR marks them given. */
function CopyRequests({ employee }: { employee: string }) {
  const today = usePersonDay(employee)
  const { t, locale } = useT()
  const { data } = useReadAction<{ requests: CopyRequestView[] }>(app, 'copyRequestList', { employee }, { collections: ['copyRequests'] })
  const [editing, setEditing] = useState<CopyRequestView | 'new' | null>(null)
  const requests = data?.requests ?? []
  const day = today
  const partsOf = (r: CopyRequestView) => (r.parts.length ? r.parts.map((p) => p.toUpperCase()).join(', ') : t('copyWholeFile'))
  return (
    <Section
      title={t('copyRequests')}
      description={t('copyRequestsHint')}
      actions={
        <Button size="sm" icon="add" onPress={() => setEditing('new')}>
          {t('copyRequestAdd')}
        </Button>
      }
    >
      {requests.length ? (
        <List>
          {requests.map((r) => (
            <ListItem
              key={r.id}
              title={t('copyRequestFrom', { date: formatDate(r.receivedOn, locale), who: r.requester ?? t('copyRequesterSelf') })}
              subtitle={[partsOf(r), r.givenOn && r.form ? t('copyGiven', { date: formatDate(r.givenOn, locale), form: t(`copyForm_${r.form}`) }) : t('copyDue', { date: formatDate(r.dueOn, locale) })].join(' · ')}
              icon={r.givenOn ? 'check' : 'clock'}
              marker={!r.givenOn && r.dueOn < day ? 'alert' : undefined}
              markerLabel={!r.givenOn && r.dueOn < day ? t('copyLate') : undefined}
              menu={[{ id: 'edit', label: t('edit'), icon: 'edit' }]}
              onMenuSelect={() => setEditing(r)}
            />
          ))}
        </List>
      ) : (
        <Text tone="muted">{t('copyRequestsNone')}</Text>
      )}
      {editing ? <CopyRequestDialog employee={employee} request={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
    </Section>
  )
}

function CopyRequestDialog({ employee, request, onClose }: { employee: string; request: CopyRequestView | null; onClose: () => void }) {
  const today = usePersonDay(employee)
  const { t } = useT()
  const save = useAction(app, 'saveCopyRequest')
  const [receivedOn, setReceivedOn] = useState(request?.receivedOn ?? today)
  const [requester, setRequester] = useState(request?.requester ?? '')
  const [parts, setParts] = useState<FilePart[]>((request?.parts ?? []).filter((p): p is FilePart => (FILE_PARTS as readonly string[]).includes(p)))
  const [note, setNote] = useState(request?.note ?? '')
  const [givenOn, setGivenOn] = useState(request?.givenOn ?? '')
  const [form, setForm] = useState<CopyForm | ''>(request?.form ?? '')
  async function submit() {
    const ok = await attempt(() =>
      save.run({
        ...(request ? { request: request.id } : { employee }),
        receivedOn,
        requester: requester.trim() || null,
        parts,
        note: note.trim() || null,
        givenOn: givenOn || null,
        ...(givenOn && form ? { form } : {}),
      }),
    )
    if (ok) onClose()
  }
  return (
    <Dialog
      open
      title={request ? t('copyRequestEdit') : t('copyRequestAdd')}
      description={t('copyRequestDialogHint')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" disabled={!receivedOn || Boolean(givenOn && !form)} loading={save.loading}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('copyReceivedOn')} type="date" value={receivedOn} onChange={setReceivedOn} required />
          <TextField label={t('copyRequester')} value={requester} description={t('copyRequesterHint')} onChange={setRequester} />
          <Stack gap="xs">
            <Text weight="medium">{t('copyParts')}</Text>
            {FILE_PARTS.map((p) => (
              <Switch key={p} label={t(`filePart_${p}`)} checked={parts.includes(p)} onChange={(v) => setParts((all) => (v ? [...all, p] : all.filter((x) => x !== p)))} />
            ))}
            <Text tone="muted" size="sm">{t('copyPartsHint')}</Text>
          </Stack>
          <TextField label={t('note')} value={note} multiline onChange={setNote} />
          <TextField label={t('copyGivenOn')} type="date" value={givenOn} min={receivedOn} onChange={setGivenOn} />
          {givenOn ? <Select label={t('copyFormLabel')} value={form} placeholder={t('choose')} options={COPY_FORMS.map((f) => ({ value: f, label: t(`copyForm_${f}`) }))} onChange={(v) => setForm(v as CopyForm | '')} /> : null}
        </Stack>
      </Form>
    </Dialog>
  )
}

type DokSet = { exportedOn: string; employer: string; documents: { document: string; kind: string; file: FileRef; name: string; xml: string }[] }
const DOK_SELECTION = [...FILE_PARTS, 'records'] as const

/**
 * A Polish file, or some of its parts, as the regulation on employee
 * documentation wants it for a copy or a move (§§ 13–14, § 18 ust. 2): each
 * document in its own file with an XML file of its metadata of the same name,
 * all in one ZIP. HR seals it with a qualified seal outside HR Core.
 */
function DokExportDialog({ employee, personName, onClose }: { employee: string; personName: string; onClose: () => void }) {
  const today = usePersonDay(employee)
  const { t } = useT()
  const client = useClient(app)
  const run = useAction(app, 'dokExport')
  const [chosen, setChosen] = useState<(typeof DOK_SELECTION)[number][]>([])
  const [idType, setIdType] = useState('')
  const [idNumber, setIdNumber] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit() {
    const target = await saveFileDialog({ name: `${safeName(`${t('dokExportFile')} ${personName}`)} ${today}.zip` })
    if (!target) return
    setBusy(true)
    const ok = await attempt(async () => {
      const set = (await run.run({ employee, parts: chosen, ...(idType.trim() && idNumber.trim() ? { idType: idType.trim(), idNumber: idNumber.trim() } : {}) })) as unknown as DokSet
      const entries: Record<string, Uint8Array> = {}
      for (const d of set.documents) {
        entries[d.name] = new Uint8Array(await (await client.files.download(d.file.id)).arrayBuffer())
        entries[`${d.name}.xml`] = new TextEncoder().encode(d.xml)
      }
      await client.files.save(new Blob([zipSync(entries, { level: 6 })], { type: 'application/zip' }), target)
    })
    setBusy(false)
    if (ok) {
      void notify({ message: t('exportDone', { name: target.name }), tone: 'success' })
      onClose()
    }
  }
  return (
    <Dialog
      open
      title={t('dokExport')}
      description={t('dokExportHint')}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" loading={busy} onPress={() => void submit()}>
            {t('dokExportRun')}
          </Button>
        </Stack>
      }
    >
      <Stack gap="md">
        <Stack gap="xs">
          <Text weight="medium">{t('dokParts')}</Text>
          {DOK_SELECTION.map((p) => (
            <Switch key={p} label={p === 'records' ? t('dokRecords') : t(`filePart_${p}`)} checked={chosen.includes(p)} onChange={(v) => setChosen((all) => (v ? [...all, p] : all.filter((x) => x !== p)))} />
          ))}
          <Text tone="muted" size="sm">{t('dokPartsHint')}</Text>
        </Stack>
        <TextField label={t('dokIdType')} value={idType} description={t('dokIdHint')} onChange={setIdType} />
        <TextField label={t('dokIdNumber')} value={idNumber} onChange={setIdNumber} />
        <Text tone="muted" size="sm">{t('dokSealHint')}</Text>
      </Stack>
    </Dialog>
  )
}

/** The kind of a document of a Polish file as the regulation codes it: the letter of § 3 (or a § 6 code outside the parts) and a sub-part number. */
function KindField({ part, value, fallback, onChange }: { part: FilePart | null; value: string; fallback: string | null; onChange: (v: string) => void }) {
  const { t } = useT()
  const { sub, letter } = kindParts(value || null)
  const letters = part ? DOK_LETTERS[part].map((l) => `${part.toUpperCase()}${l}`) : [...DOK_OUTSIDE]
  // Empty stays the default: no letter where the part needs one, no sub-part for A and D.
  const compose = (n: number | null, l: string | null) => {
    if (!part) return l ?? ''
    if (DOK_LETTERS[part].length && !l) return ''
    if (!DOK_LETTERS[part].length && n === null) return ''
    return kindCode(part, n, l) ?? ''
  }
  const setLetter = (v: string) => onChange(compose(sub, v ? (part ? v.slice(1) : v) : null))
  const setSub = (v: string) => {
    const n = v.trim() === '' ? null : Number(v)
    if (n === null || (Number.isInteger(n) && n >= 0 && n <= 99)) onChange(compose(n, letter))
  }
  return (
    <Stack gap="xs">
      {letters.length ? (
        <Select
          label={t('dokKind')}
          value={shown(part ? (letter ? `${part.toUpperCase()}${letter}` : '') : (letter ?? ''))}
          options={[{ value: shown(''), label: fallback ? t('dokKindDefault', { kind: dokKindLabel(t, fallback) }) : t('dokKindNone') }, ...letters.map((c) => ({ value: c, label: dokKindLabel(t, c) }))]}
          onChange={(v) => setLetter(picked(v))}
        />
      ) : null}
      {part ? <TextField label={t('dokSubPart')} type="number" value={sub === null ? '' : String(sub)} description={t('dokSubPartHint')} onChange={setSub} /> : null}
      <Text tone="muted" size="sm">{t('dokKindHint')}</Text>
    </Stack>
  )
}

/** A kind's code with its name from the regulation, e.g. "B b · Employment contract". */
export function dokKindLabel(t: T, code: string): string {
  const { letter } = kindParts(code)
  const key = code.startsWith('6pkt') ? code : letter ? `${code[0]}${letter}` : code[0]!
  const name = t(`dokKind_${key}` as never)
  return code.startsWith('6pkt') ? `§ 6 ${code.slice(4)} · ${name}` : `${code} · ${name}`
}

type HoldView = { id: string; noticedOn: string; endedOn: string | null; toldOn: string | null; note: string | null; tellFrom: string | null; keptUntil: string | null }

/** Proceedings a Polish file is or may be evidence in: the file stays until they ended and the former employee was told they may collect it. */
function FileHolds({ employee }: { employee: string }) {
  const today = usePersonDay(employee)
  const { t, locale } = useT()
  const { data } = useReadAction<{ holds: HoldView[] }>(app, 'fileHoldList', { employee }, { collections: ['fileHolds'] })
  const [editing, setEditing] = useState<HoldView | 'new' | null>(null)
  const holds = data?.holds ?? []
  const day = today
  const stateOf = (h: HoldView) =>
    !h.endedOn ? t('holdRunning') : !h.toldOn ? (h.tellFrom && h.tellFrom <= day ? t('holdTellNow') : t('holdTellFrom', { date: formatDate(h.tellFrom!, locale) })) : t('holdKeptUntil', { date: formatDate(h.keptUntil!, locale) })
  return (
    <Section
      title={t('fileHolds')}
      description={t('fileHoldsHint')}
      actions={
        <Button size="sm" icon="add" onPress={() => setEditing('new')}>
          {t('fileHoldAdd')}
        </Button>
      }
    >
      {holds.length ? (
        <List>
          {holds.map((h) => (
            <ListItem
              key={h.id}
              title={h.note ?? t('fileHoldSince', { date: formatDate(h.noticedOn, locale) })}
              subtitle={[t('fileHoldSince', { date: formatDate(h.noticedOn, locale) }), stateOf(h)].join(' · ')}
              icon={h.keptUntil && h.keptUntil <= day ? 'check' : 'lock'}
              menu={[{ id: 'edit', label: t('edit'), icon: 'edit' }]}
              onMenuSelect={() => setEditing(h)}
            />
          ))}
        </List>
      ) : (
        <Text tone="muted">{t('fileHoldsNone')}</Text>
      )}
      {editing ? <FileHoldDialog employee={employee} hold={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
    </Section>
  )
}

function FileHoldDialog({ employee, hold, onClose }: { employee: string; hold: HoldView | null; onClose: () => void }) {
  const today = usePersonDay(employee)
  const { t } = useT()
  const save = useAction(app, 'saveFileHold')
  const [noticedOn, setNoticedOn] = useState(hold?.noticedOn ?? today)
  const [endedOn, setEndedOn] = useState(hold?.endedOn ?? '')
  const [toldOn, setToldOn] = useState(hold?.toldOn ?? '')
  const [note, setNote] = useState(hold?.note ?? '')
  async function submit() {
    const ok = await attempt(() => save.run({ ...(hold ? { hold: hold.id } : { employee }), noticedOn, endedOn: endedOn || null, toldOn: endedOn ? toldOn || null : null, note: note.trim() || null }))
    if (ok) onClose()
  }
  return (
    <Dialog
      open
      title={hold ? t('fileHoldEdit') : t('fileHoldAdd')}
      description={t('fileHoldDialogHint')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" disabled={!noticedOn} loading={save.loading}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('fileHoldNote')} value={note} description={t('fileHoldNoteHint')} onChange={setNote} />
          <TextField label={t('fileHoldNoticedOn')} type="date" value={noticedOn} onChange={setNoticedOn} required />
          <TextField label={t('fileHoldEndedOn')} type="date" value={endedOn} min={noticedOn} description={t('fileHoldEndedOnHint')} onChange={setEndedOn} />
          {endedOn ? <TextField label={t('fileHoldToldOn')} type="date" value={toldOn} min={endedOn} description={t('fileHoldToldOnHint')} onChange={setToldOn} /> : null}
        </Stack>
      </Form>
    </Dialog>
  )
}

function PartSelect({ value, fallback, onChange }: { value: FilePart | ''; fallback: FilePart | null; onChange: (v: FilePart | '') => void }) {
  const { t } = useT()
  return (
    <Stack gap="xs">
      <Select
        label={t('filePart')}
        value={shown(value)}
        options={[{ value: shown(''), label: fallback ? t('filePartDefault', { part: t(`filePart_${fallback}`) }) : t('filePartNone') }, ...FILE_PARTS.map((p) => ({ value: p, label: t(`filePart_${p}`) }))]}
        onChange={(v) => onChange(picked(v) as FilePart | '')}
      />
      <Text tone="muted" size="sm">{t('filePartHint')}</Text>
    </Stack>
  )
}

function AddDocumentDialog({ employee, categories, manage, parts, onClose }: { employee: string; categories: CategoryView[]; manage: boolean; parts: boolean; onClose: () => void }) {
  const today = usePersonDay(employee)
  const { t } = useT()
  const add = useAction(app, 'addDocument')
  const [file, setFile] = useState<FileRef | null>(null)
  const [form, setForm] = useState({ category: categories[0]?.id ?? '', title: '', date: today, validUntil: '', comment: '', acknowledge: false, notify: true, part: '' as FilePart | '', kind: '' })
  const defaultPart = categories.find((c) => c.id === form.category)?.part ?? null
  const kindPart = (form.part || defaultPart || null) as FilePart | null
  const system = (categories.find((c) => c.id === form.category)?.system ?? null) as SystemCategory | null
  const shownToPerson = categories.find((c) => c.id === form.category)?.person !== 'none'
  const validOk = !form.validUntil || form.validUntil >= form.date
  const ready = Boolean(file && form.category && form.title.trim() && form.date) && validOk
  async function submit() {
    if (!ready || !file) return
    const ok = await attempt(() =>
      add.run({ employee, category: form.category, title: form.title.trim(), date: form.date, validUntil: form.validUntil || null, comment: form.comment.trim() || null, file, acknowledge: manage && shownToPerson ? form.acknowledge : false, notify: shownToPerson ? form.notify : false, ...(parts && manage && form.part ? { part: form.part } : {}), ...(parts && manage && form.kind ? { kind: form.kind } : {}) }),
    )
    if (ok) onClose()
  }
  return (
    <Dialog
      open
      title={t('addDocument')}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" disabled={!ready} loading={add.loading} onPress={() => void submit()}>
            {t('addDocument')}
          </Button>
        </Stack>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <FileField
            label={t('documentFile')}
            collection="personnelDocuments"
            field="file"
            required
            value={file}
            onChange={(f) => {
              setFile(f)
              if (f && !form.title.trim()) setForm((x) => ({ ...x, title: f.name.replace(/\.[^.]+$/, '') }))
            }}
          />
          <Select label={t('documentCategory')} value={form.category} options={categories.map((c) => ({ value: c.id, label: categoryName(t, c) }))} onChange={(v) => setForm((x) => ({ ...x, category: v }))} />
          {parts && manage ? <PartSelect value={form.part} fallback={defaultPart} onChange={(v) => setForm((x) => ({ ...x, part: v, kind: '' }))} /> : null}
          {parts && manage ? <KindField part={kindPart} value={form.kind} fallback={kindOf({ part: kindPart }, system)} onChange={(v) => setForm((x) => ({ ...x, kind: v }))} /> : null}
          <TextField label={t('documentTitle')} required value={form.title} onChange={(v) => setForm((x) => ({ ...x, title: v }))} />
          <TextField label={t('documentDate')} type="date" value={form.date} description={t('documentDateHint')} onChange={(v) => setForm((x) => ({ ...x, date: v }))} />
          <TextField label={t('validUntil')} type="date" value={form.validUntil} description={t('validUntilHint')} error={validOk ? undefined : t('validUntilBeforeDate')} onChange={(v) => setForm((x) => ({ ...x, validUntil: v }))} />
          <TextField label={t('documentComment')} multiline value={form.comment} onChange={(v) => setForm((x) => ({ ...x, comment: v }))} />
          {manage ? null : <Text tone="muted">{t('uploadReviewedHint')}</Text>}
          {manage && shownToPerson ? <Switch label={t('askToConfirm')} description={t('askToConfirmHint')} checked={form.acknowledge} onChange={(v) => setForm((x) => ({ ...x, acknowledge: v }))} /> : null}
          {manage && shownToPerson ? <Switch label={t('tellPerson')} checked={form.notify} onChange={(v) => setForm((x) => ({ ...x, notify: v }))} /> : null}
          {manage && !shownToPerson ? <Text tone="muted">{t('notShownToPerson')}</Text> : null}
        </Stack>
      </Form>
    </Dialog>
  )
}

function EditDocumentDialog({ document: d, categories, parts, onClose }: { document: DocumentView; categories: CategoryView[]; parts: boolean; onClose: () => void }) {
  const { t } = useT()
  const update = useAction(app, 'updateDocument')
  const [form, setForm] = useState({ category: d.category, title: d.title, date: d.date, validUntil: d.validUntil ?? '', comment: d.comment ?? '', acknowledge: d.acknowledge, keep: d.keep, keepReason: d.keepReason ?? '', part: (d.part ?? '') as FilePart | '', kind: d.kind ?? '' })
  const system = (categories.find((c) => c.id === form.category)?.system ?? null) as SystemCategory | null
  const shownToPerson = categories.find((c) => c.id === form.category)?.person !== 'none'
  const validOk = !form.validUntil || form.validUntil >= form.date
  async function submit() {
    if (!form.title.trim() || !validOk) return
    const ok = await attempt(() =>
      update.run({
        document: d.id,
        category: form.category,
        title: form.title.trim(),
        date: form.date,
        validUntil: form.validUntil || null,
        comment: form.comment.trim() || null,
        acknowledge: shownToPerson ? form.acknowledge : false,
        keep: form.keep,
        keepReason: form.keep ? form.keepReason.trim() || null : null,
        ...(parts ? { part: form.part || null, kind: form.kind || null } : {}),
      }),
    )
    if (ok) onClose()
  }
  return (
    <Dialog
      open
      title={t('editDocument')}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" disabled={!form.title.trim() || !validOk} loading={update.loading} onPress={() => void submit()}>
            {t('save')}
          </Button>
        </Stack>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <Select label={t('documentCategory')} value={form.category} options={categories.map((c) => ({ value: c.id, label: categoryName(t, c) }))} onChange={(v) => setForm((x) => ({ ...x, category: v }))} />
          {parts ? <PartSelect value={form.part} fallback={null} onChange={(v) => setForm((x) => ({ ...x, part: v, kind: x.kind && kindFits(x.kind, v || null) ? x.kind : '' }))} /> : null}
          {parts ? <KindField part={(form.part || null) as FilePart | null} value={form.kind} fallback={kindOf({ part: form.part || null }, system)} onChange={(v) => setForm((x) => ({ ...x, kind: v }))} /> : null}
          <TextField label={t('documentTitle')} required value={form.title} onChange={(v) => setForm((x) => ({ ...x, title: v }))} />
          <TextField label={t('documentDate')} type="date" value={form.date} onChange={(v) => setForm((x) => ({ ...x, date: v }))} />
          <TextField label={t('validUntil')} type="date" value={form.validUntil} description={t('validUntilHint')} error={validOk ? undefined : t('validUntilBeforeDate')} onChange={(v) => setForm((x) => ({ ...x, validUntil: v }))} />
          <TextField label={t('documentComment')} multiline value={form.comment} onChange={(v) => setForm((x) => ({ ...x, comment: v }))} />
          {shownToPerson ? <Switch label={t('askToConfirm')} description={t('askToConfirmHint')} checked={form.acknowledge} onChange={(v) => setForm((x) => ({ ...x, acknowledge: v }))} /> : null}
          <Switch label={t('keepDocument')} description={t('keepDocumentHint')} checked={form.keep} onChange={(v) => setForm((x) => ({ ...x, keep: v }))} />
          {form.keep ? <TextField label={t('keepReason')} value={form.keepReason} onChange={(v) => setForm((x) => ({ ...x, keepReason: v }))} /> : null}
          <Text tone="muted" size="sm">
            {t('checksum', { sha: d.sha256 })}
          </Text>
        </Stack>
      </Form>
    </Dialog>
  )
}

type Listed = { documents: (DocumentView & { name: string })[]; more: boolean }
type HubView = 'all' | 'toReview' | 'expiring' | 'unconfirmed' | 'due' | 'categories'
type TableFilter = 'all' | 'toReview' | 'expiring' | 'unconfirmed'

/** What a saved view of the documents keeps: which documents, category, title and a timeframe of the document date. */
type TableState = { filter: TableFilter; category: string; query: string; from: string; until: string }

const TABLE_FILTERS: readonly TableFilter[] = ['all', 'toReview', 'expiring', 'unconfirmed']
const START: TableState = { filter: 'all', category: 'all', query: '', from: '', until: '' }

function tableState(raw: unknown): TableState {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const text = (k: string) => (typeof v[k] === 'string' ? (v[k] as string) : '')
  const date = (k: string) => (/^\d{4}-\d{2}-\d{2}$/.test(text(k)) ? text(k) : '')
  return { filter: TABLE_FILTERS.includes(v.filter as TableFilter) ? (v.filter as TableFilter) : 'all', category: text('category') || 'all', query: text('query'), from: date('from'), until: date('until') }
}

/** HR's view across every personnel file they manage: all documents, those waiting for confirmation, those due for deletion, and the categories; filters saved as views. */
export function DocumentsPage() {
  const { t } = useT()
  const { hr } = useHr()
  const { user } = useMe(app)
  const [tab, setTab] = useState<HubView>('all')
  const [table, setTable] = useState<TableState>(START)
  const saved = useCollection(app, 'peopleViews', { orderBy: { field: 'name' }, limit: 200 })
  const views = saved.items.filter((v) => listOf(v) === 'documents')
  const [viewId, setViewId] = useState<string | null>(null)
  const [naming, setNaming] = useState(false)
  const saveView = useAction(app, 'saveView')
  const deleteView = useAction(app, 'deleteView')
  const chosen = views.find((v) => v.id === viewId) ?? null
  const shown = views.filter((v) => v.shared || v.owner === user?.id)
  const mayChange = (v: Rec<'peopleViews'> | null) => Boolean(v && (v.owner === user?.id || hr))
  const open = (state: TableState) => {
    setTable(state)
    setTab(state.filter)
  }
  // The default view of the documents opens first, once.
  const opened = useRef(false)
  useEffect(() => {
    if (opened.current || saved.loading) return
    opened.current = true
    const fallback = views.find((v) => v.isDefault)
    if (fallback) {
      setViewId(fallback.id)
      open(tableState(fallback.state))
    }
  }, [saved.loading])
  async function onViewMenu(id: string) {
    if (id.startsWith('view:')) {
      const v = views.find((x) => x.id === id.slice(5))
      if (v) {
        setViewId(v.id)
        open(tableState(v.state))
      }
      return
    }
    if (id === 'all') {
      setViewId(null)
      open(START)
    }
    if (id === 'saveAs') setNaming(true)
    if (id === 'update' && chosen) await attempt(() => saveView.run({ view: chosen.id, state: table }))
    if (id === 'share' && chosen) await attempt(() => saveView.run({ view: chosen.id, shared: !chosen.shared }))
    if (id === 'default' && chosen) await attempt(() => saveView.run({ view: chosen.id, isDefault: !chosen.isDefault }))
    if (id === 'delete' && chosen && (await attempt(() => deleteView.run({ view: chosen.id })))) setViewId(null)
  }
  const tabs = [
    { value: 'all', label: t('allDocuments') },
    { value: 'toReview', label: t('toReview') },
    { value: 'expiring', label: t('expiringDocuments') },
    { value: 'unconfirmed', label: t('waitingForConfirmation') },
    { value: 'due', label: t('dueForDeletion') },
    ...(hr ? [{ value: 'categories', label: t('documentCategories') }] : []),
  ]
  const inTable = tab === 'all' || tab === 'toReview' || tab === 'expiring' || tab === 'unconfirmed'
  const viewMenu = (
    <Menu
      label={chosen?.name ?? t('allDocumentsView')}
      icon="layers"
      items={[
        { id: 'all', label: t('allDocumentsView'), checked: !chosen },
        ...shown.map((v) => ({ id: `view:${v.id}`, label: v.isDefault ? `${v.name} · ${t('defaultView')}` : v.name, checked: v.id === chosen?.id })),
        { type: 'separator' as const },
        { id: 'saveAs', label: t('saveViewAs'), icon: 'add' as const },
        ...(chosen && mayChange(chosen) ? [{ id: 'update', label: t('updateView'), icon: 'save' as const }] : []),
        ...(chosen && hr ? [{ id: 'share', label: t('shareView'), icon: 'users' as const, checked: Boolean(chosen.shared) }] : []),
        ...(chosen && hr ? [{ id: 'default', label: t('makeDefaultView'), icon: 'star' as const, checked: Boolean(chosen.isDefault) }] : []),
        ...(chosen && mayChange(chosen) ? [{ id: 'delete', label: t('delete'), icon: 'trash' as const, tone: 'danger' as const }] : []),
      ]}
      onSelect={(id) => void onViewMenu(id)}
    />
  )
  return (
    <Page title={t('documents')} icon="file" actions={inTable ? viewMenu : undefined}>
      <Tabs
        value={tab}
        tabs={tabs}
        label={t('documents')}
        onChange={(v) => {
          setTab(v as HubView)
          if (TABLE_FILTERS.includes(v as TableFilter)) setTable((s) => ({ ...s, filter: v as TableFilter }))
        }}
      />
      {inTable ? <DocumentTable state={{ ...table, filter: tab as TableFilter }} onChange={(patch) => setTable((s) => ({ ...s, ...patch }))} /> : null}
      {tab === 'due' ? <DueDocuments /> : null}
      {tab === 'categories' && hr ? <Categories /> : null}
      <ViewNameDialog
        open={naming}
        onClose={() => setNaming(false)}
        onSave={async (name) => {
          const made = (await saveView.run({ name, list: 'documents', state: { ...table, filter: tab } })) as { id: string }
          setViewId(made.id)
          setNaming(false)
        }}
      />
    </Page>
  )
}

const EMPTY_TEXT = { all: 'noDocuments', toReview: 'noneToReview', expiring: 'noneExpiring', unconfirmed: 'noneWaiting' } as const

function DocumentTable({ state, onChange }: { state: TableState; onChange: (patch: Partial<TableState>) => void }) {
  const dayOf = usePeopleDays()
  const { t, locale } = useT()
  const navigate = useNavigate()
  const { filter, category, query, from, until } = state
  const categories = useReadAction<{ categories: CategoryView[] }>(app, 'documentCategoryList', {}, { collections: ['documentCategories'] })
  const { data, loading, error } = useReadAction<Listed>(
    app,
    'documentList',
    { category: category === 'all' ? null : category, query: query.trim() || null, from: from || null, until: until || null, unconfirmed: filter === 'unconfirmed', toReview: filter === 'toReview', expiring: filter === 'expiring' },
    { collections: FILE_COLLECTIONS },
  )
  const byId = new Map((categories.data?.categories ?? []).map((c) => [c.id, c]))
  if (error && !data) return <EmptyState icon="lock" title={t('documentsHrOnly')} />
  return (
    <Stack gap="md">
      <Stack direction="horizontal" gap="sm" wrap>
        <TextField label={t('searchDocuments')} size="sm" value={query} onChange={(q) => onChange({ query: q })} />
        <Select
          label={t('documentCategory')}
          value={category}
          options={[{ value: 'all', label: t('allCategories') }, ...(categories.data?.categories ?? []).map((c) => ({ value: c.id, label: categoryName(t, c) }))]}
          onChange={(c) => onChange({ category: c })}
        />
        <TextField label={t('documentsFrom')} type="date" size="sm" value={from} onChange={(d) => onChange({ from: d })} />
        <TextField label={t('documentsUntil')} type="date" size="sm" value={until} onChange={(d) => onChange({ until: d })} />
      </Stack>
      {loading && !data ? (
        <Skeleton lines={6} />
      ) : (
        <Table
          columns={[
            { key: 'person', label: t('person') },
            { key: 'title', label: t('documentTitle') },
            { key: 'category', label: t('documentCategory') },
            { key: 'date', label: t('documentDate') },
            { key: 'validUntil', label: t('validUntil') },
            { key: 'state', label: t('state') },
          ]}
          rows={(data?.documents ?? []).map((d) => ({
            id: d.employee,
            person: d.name,
            title: d.title,
            category: categoryName(t, byId.get(d.category)),
            date: formatDate(d.date, locale),
            validUntil: d.validUntil ? formatDate(d.validUntil, locale) : '',
            state: [d.toReview ? t('toReview') : null, d.validUntil && d.validUntil < dayOf(d.employee) ? t('expiredOn', { date: formatDate(d.validUntil, locale) }) : null, d.acknowledge ? (d.acknowledgedAt ? t('readOn', { date: formatDate(d.acknowledgedAt.slice(0, 10), locale) }) : t('waitingForConfirmation')) : null]
              .filter(Boolean)
              .join(' · '),
          }))}
          rowPath="/people/{id}"
          onRowPress={(id) => navigate(`/people/${id}`)}
          emptyText={t(EMPTY_TEXT[filter])}
        />
      )}
      {data?.more ? <Text tone="muted">{t('moreDocuments')}</Text> : null}
    </Stack>
  )
}

function DueDocuments() {
  const { t, locale } = useT()
  const { data, loading, error } = useReadAction<Listed>(app, 'documentsDue', {}, { collections: FILE_COLLECTIONS })
  const remove = useAction(app, 'deleteDueDocuments')
  const [selected, setSelected] = useState<string[]>([])
  if (error && !data) return <EmptyState icon="lock" title={t('dueNeedsDeletionRight')} />
  if (loading && !data) return <Skeleton lines={6} />
  const docs = data?.documents ?? []
  return (
    <Stack gap="md">
      <Text tone="muted">{t('dueHint')}</Text>
      <Table
        columns={[
          { key: 'person', label: t('person') },
          { key: 'title', label: t('documentTitle') },
          { key: 'date', label: t('documentDate') },
          { key: 'deleteFrom', label: t('deletableFrom') },
        ]}
        rows={docs.map((d) => ({ id: d.id, person: d.name, title: d.title, date: formatDate(d.date, locale), deleteFrom: formatDate(d.deleteFrom, locale) }))}
        selectable
        selected={selected}
        onSelectionChange={setSelected}
        emptyText={t('noDocumentsDue')}
      />
      {selected.length ? (
        <Stack direction="horizontal" justify="end">
          <Button variant="danger" icon="trash" loading={remove.loading} onPress={() => void attempt(() => remove.run({ documents: selected.slice(0, 200) })).then((ok) => (ok ? setSelected([]) : undefined))}>
            {t('deleteDue', { n: Math.min(selected.length, 200) })}
          </Button>
        </Stack>
      ) : null}
    </Stack>
  )
}

function Categories() {
  const { t, lang } = useT()
  const { data } = useReadAction<{ categories: CategoryView[] }>(app, 'documentCategoryList', {}, { collections: ['documentCategories'] })
  const remove = useAction(app, 'deleteDocumentCategory')
  const [editing, setEditing] = useState<CategoryView | 'new' | null>(null)
  const describe = (c: CategoryView) =>
    [
      t(`access_${c.person}`),
      c.managers ? t('managersSee') : null,
      c.health ? t('healthData') : null,
      c.retentionYears !== null ? t(pluralKey(lang, 'keepYearsFrom', c.retentionYears), { n: c.retentionYears, from: t(`from_${c.retentionFrom}`) }) : t('keepWithRecord'),
      t('remindDaysBefore', { n: c.expiryNoticeDays ?? DEFAULT_EXPIRY_NOTICE_DAYS }),
    ]
      .filter(Boolean)
      .join(' · ')
  return (
    <Section
      title={t('documentCategories')}
      description={t('categoriesHint')}
      actions={
        <Button icon="add" onPress={() => setEditing('new')}>
          {t('newCategory')}
        </Button>
      }
    >
      <List>
        {(data?.categories ?? []).map((c) => (
          <ListItem
            key={c.id}
            icon={c.health ? 'lock' : 'folder'}
            title={categoryName(t, c)}
            subtitle={describe(c)}
            quiet={c.archived}
            meta={c.archived ? t('archivedCategory') : undefined}
            menu={[{ id: 'edit', label: t('edit'), icon: 'edit' }, ...(c.system ? [] : [{ id: 'delete', label: t('delete'), icon: 'trash' as const, tone: 'danger' as const }])]}
            onMenuSelect={(id) => (id === 'edit' ? setEditing(c) : void attempt(() => remove.run({ category: c.id })))}
          />
        ))}
      </List>
      {editing ? <CategoryDialog category={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
    </Section>
  )
}

function CategoryDialog({ category: c, onClose }: { category: CategoryView | null; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveDocumentCategory')
  const [form, setForm] = useState({
    name: c?.name ?? '',
    person: c?.person ?? ('none' as PersonAccess),
    managers: c?.managers ?? false,
    health: c?.health ?? false,
    years: c?.retentionYears === null || c?.retentionYears === undefined ? '' : String(c.retentionYears),
    from: c?.retentionFrom ?? ('exit' as RetentionFrom),
    archived: c?.archived ?? false,
    notice: c && c.expiryNoticeDays !== DEFAULT_EXPIRY_NOTICE_DAYS ? String(c.expiryNoticeDays) : '',
    part: (c?.part ?? '') as FilePart | '',
  })
  const years = form.years.trim() === '' ? null : Number(form.years)
  const validYears = years === null || (Number.isInteger(years) && years >= 0 && years <= MAX_DOCUMENT_RETENTION_YEARS)
  const notice = form.notice.trim() === '' ? null : Number(form.notice)
  const validNotice = notice === null || (Number.isInteger(notice) && notice >= 0 && notice <= 365)
  const ready = validYears && validNotice && (Boolean(c?.system) || Boolean(form.name.trim()))
  async function submit() {
    if (!ready) return
    const ok = await attempt(() =>
      save.run({
        ...(c ? { category: c.id } : {}),
        name: form.name.trim() || null,
        person: form.person,
        managers: form.health ? false : form.managers,
        health: form.health,
        retentionYears: years,
        retentionFrom: form.from,
        archived: form.archived,
        expiryNoticeDays: notice,
        part: form.part || null,
      }),
    )
    if (ok) onClose()
  }
  return (
    <Dialog
      open
      title={c ? t('editCategory') : t('newCategory')}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" disabled={!ready} loading={save.loading} onPress={() => void submit()}>
            {t('save')}
          </Button>
        </Stack>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('name')} value={form.name} placeholder={c?.system ? t(`category_${c.system}` as Parameters<T>[0]) : undefined} description={c?.system ? t('systemCategoryHint') : undefined} onChange={(v) => setForm((x) => ({ ...x, name: v }))} />
          <Select label={t('personAccess')} value={form.person} options={PERSON_ACCESS.map((p) => ({ value: p, label: t(`access_${p}`) }))} onChange={(v) => setForm((x) => ({ ...x, person: v as PersonAccess }))} />
          <Switch label={t('healthData')} description={t('healthDataHint')} checked={form.health} onChange={(v) => setForm((x) => ({ ...x, health: v, managers: v ? false : x.managers }))} />
          {form.health ? null : <Switch label={t('managersSee')} checked={form.managers} onChange={(v) => setForm((x) => ({ ...x, managers: v }))} />}
          <TextField label={t('keepYears')} type="number" value={form.years} description={t('keepYearsHint')} error={validYears ? undefined : t('keepYearsInvalid', { n: MAX_DOCUMENT_RETENTION_YEARS })} onChange={(v) => setForm((x) => ({ ...x, years: v }))} />
          {years !== null ? <Select label={t('retentionFrom')} value={form.from} options={RETENTION_FROM.map((r) => ({ value: r, label: t(`from_${r}`) }))} onChange={(v) => setForm((x) => ({ ...x, from: v as RetentionFrom }))} /> : null}
          <TextField label={t('expiryNoticeDays')} type="number" value={form.notice} placeholder={String(DEFAULT_EXPIRY_NOTICE_DAYS)} description={t('expiryNoticeDaysHint')} error={validNotice ? undefined : t('expiryNoticeDaysInvalid')} onChange={(v) => setForm((x) => ({ ...x, notice: v }))} />
          <Text tone="muted" size="sm">{t('filePartDefaultHint')}</Text>
          <Select label={t('filePartDefaultLabel')} value={shown(form.part)} options={[{ value: shown(''), label: t('filePartNone') }, ...FILE_PARTS.map((p) => ({ value: p, label: t(`filePart_${p}`) }))]} onChange={(v) => setForm((x) => ({ ...x, part: picked(v) as FilePart | '' }))} />
          {c ? <Switch label={t('archivedCategory')} description={t('archivedCategoryHint')} checked={form.archived} onChange={(v) => setForm((x) => ({ ...x, archived: v }))} /> : null}
        </Stack>
      </Form>
    </Dialog>
  )
}
