import { useEffect, useState } from 'react'
import { useAction, usePeople } from '@openbase/app-sdk/react'
import { Button, Card, Dialog, Select, Stack, Text, TextField, notify } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useStrings } from '../i18n'
import { problem, type SignerRow } from '../model'

export type SignerDraft = { key: string; id?: string; person: string | null; name: string; address: string; role: string }

let n = 0
export const blankSigner = (person: string | null = null): SignerDraft => ({ key: `s${++n}`, person, name: '', address: '', role: '' })

export const toInput = (s: SignerDraft, template: boolean) =>
  template ? { ...(s.id ? { id: s.id } : {}), role: s.role.trim() } : { ...(s.id ? { id: s.id } : {}), ...(s.person ? { person: s.person } : { name: s.name.trim(), address: s.address.trim() }), ...(s.role.trim() ? { role: s.role.trim() } : {}) }

/** One signer to edit: a member, someone outside with name and address, or for templates a role. */
export function SignerFields({ value, onChange, template, roleLabel }: { value: SignerDraft; onChange: (v: SignerDraft) => void; template: boolean; roleLabel?: string }) {
  const t = useStrings()
  const { people } = usePeople(app)
  if (template) return <TextField label={t.doc.role} value={value.role} placeholder={t.doc.rolePlaceholder} onChange={(role) => onChange({ ...value, role })} />
  const GUEST = '__guest__'
  return (
    <Stack gap="sm">
      <Select
        label={roleLabel ?? t.doc.person}
        value={value.person ?? GUEST}
        searchable
        options={[{ value: GUEST, label: t.doc.addGuest }, ...people.map((p) => ({ value: p.id, label: p.name }))]}
        onChange={(v) => onChange({ ...value, person: v === GUEST ? null : v })}
      />
      {value.person ? null : (
        <Stack direction="horizontal" gap="sm" wrap>
          <TextField label={t.doc.name} value={value.name} onChange={(name) => onChange({ ...value, name })} />
          <TextField label={t.doc.email} type="email" value={value.address} onChange={(address) => onChange({ ...value, address })} />
        </Stack>
      )}
    </Stack>
  )
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Whether a row names someone who can sign: a member, someone outside with name and address, or a role. */
export const signerReady = (s: SignerDraft, template: boolean) => (template ? s.role.trim().length > 0 : !!s.person || (s.name.trim().length > 0 && EMAIL.test(s.address.trim())))

/** Who signs a draft and in which order. */
export function SignersDialog({ open, document, template, signers, onClose }: { open: boolean; document: string; template: boolean; signers: SignerRow[]; onClose: () => void }) {
  const t = useStrings()
  const save = useAction(app, 'setSigners')
  const [rows, setRows] = useState<SignerDraft[]>([])
  useEffect(() => {
    if (open) setRows(signers.length ? signers.map((s) => ({ key: s.id, id: s.id, person: s.person, name: s.person ? '' : s.name, address: s.address ?? '', role: s.role ?? '' })) : [blankSigner()])
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async () => {
    try {
      await save.run({ document, signers: rows.map((s) => toInput(s, template)) })
      onClose()
    } catch (err) {
      void notify(problem(err, t.common.error))
    }
  }

  return (
    <Dialog
      open={open}
      title={t.doc.editSigners}
      size="lg"
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>
            {t.common.cancel}
          </Button>
          <Button variant="primary" loading={save.loading} disabled={!rows.every((s) => signerReady(s, template))} onPress={() => void submit()}>
            {t.common.save}
          </Button>
        </>
      }
    >
      <SignerList rows={rows} onChange={setRows} template={template} />
    </Dialog>
  )
}

/** The signers being edited, in signing order. */
export function SignerList({ rows, onChange, template }: { rows: SignerDraft[]; onChange: (rows: SignerDraft[]) => void; template: boolean }) {
  const t = useStrings()
  const setRows = (f: (r: SignerDraft[]) => SignerDraft[]) => onChange(f(rows))
  const set = (i: number, v: SignerDraft) => setRows((r) => r.map((x, j) => (j === i ? v : x)))
  const swap = (i: number, j: number) =>
    setRows((r) => {
      if (j < 0 || j >= r.length) return r
      const out = [...r]
      ;[out[i], out[j]] = [out[j]!, out[i]!]
      return out
    })

  return (
    <Stack gap="md">
      {rows.map((s, i) => (
        <Card key={s.key} padding="md">
          <Stack gap="sm">
            <Stack direction="horizontal" justify="between" align="center">
              <Text weight="semibold">{i + 1}.</Text>
              <Stack direction="horizontal" gap="xs">
                <Button size="sm" variant="ghost" icon="chevron-up" label={t.doc.earlier} disabled={i === 0} onPress={() => swap(i, i - 1)} />
                <Button size="sm" variant="ghost" icon="chevron-down" label={t.doc.later} disabled={i === rows.length - 1} onPress={() => swap(i, i + 1)} />
                <Button size="sm" variant="ghost" icon="trash" label={t.doc.remove} onPress={() => setRows((r) => r.filter((_, j) => j !== i))} />
              </Stack>
            </Stack>
            <SignerFields value={s} template={template} onChange={(v) => set(i, v)} />
          </Stack>
        </Card>
      ))}
      <Stack direction="horizontal" gap="sm" wrap>
        <Button variant="secondary" icon="add" onPress={() => setRows((r) => [...r, blankSigner()])}>
          {template ? t.doc.addRole : t.doc.addGuest}
        </Button>
      </Stack>
    </Stack>
  )
}
