import { useEffect, useMemo, useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Button, Dialog, Select, Stack, Text, TextField, notify, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { fill, useStrings } from '../i18n'
import { problem, type FieldRow, type SignerRow } from '../model'
import { GENDER_KEY, OPTIONAL_WORD_KEYS } from '../../shared/types'
import { blankSigner, signerReady, toInput, type SignerDraft } from '../signer-draft'
import { SignerFields } from './signers'

type ValueKey = { key: string; required: boolean; label: string | null }

/**
 * The value keys of a template, each once, as the server checks them: a Word
 * template's placeholders first, each required but the gender that picks its
 * variants, then its value fields in reading order; a key is required when
 * one of its fields is.
 */
export function valueKeysOf(fields: FieldRow[], wordKeys: readonly string[] | null = null): ValueKey[] {
  const keys = new Map<string, ValueKey>()
  for (const key of wordKeys ?? []) keys.set(key, { key, required: !OPTIONAL_WORD_KEYS.includes(key), label: null })
  for (const f of [...fields].sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x)) {
    if (f.type !== 'value' || !f.key) continue
    const seen = keys.get(f.key)
    keys.set(f.key, { key: f.key, required: !!seen?.required || f.required, label: seen?.label ?? f.label })
  }
  return [...keys.values()]
}

/** A new document from a template: one signer for each of its roles, and the text of its value fields. */
export function UseTemplateDialog({ open, template, roles, fields, subject, onClose }: { open: boolean; template: { id: string; title: string; wordKeys?: string[] | null }; roles: SignerRow[]; fields: FieldRow[]; subject?: string; onClose: () => void }) {
  const t = useStrings()
  const navigate = useNavigate()
  const create = useAction<{ id: string }>(app, 'createFromTemplate')
  const [title, setTitle] = useState(template.title)
  const [rows, setRows] = useState<SignerDraft[]>([])
  const [values, setValues] = useState<Record<string, string>>({})
  const keys = useMemo(() => valueKeysOf(fields, template.wordKeys ?? null), [fields, template.wordKeys])
  useEffect(() => {
    if (!open) return
    setTitle(template.title)
    setRows(roles.map((r) => ({ ...blankSigner(), role: r.role ?? '' })))
    setValues({})
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async () => {
    try {
      const given = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim()))
      const { id } = await create.run({ template: template.id, title: title.trim() || undefined, signers: rows.map((r) => toInput(r, false)), ...(keys.length ? { values: given } : {}), ...(subject ? { subject } : {}) })
      onClose()
      navigate(`/documents/${id}`)
    } catch (err) {
      void notify(problem(err, t.common.error))
    }
  }

  return (
    <Dialog
      open={open}
      title={fill(t.doc.fromTemplate, { title: template.title })}
      size="lg"
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>
            {t.common.cancel}
          </Button>
          <Button variant="primary" loading={create.loading} disabled={!rows.every((r) => signerReady(r, false))} onPress={() => void submit()}>
            {t.doc.create}
          </Button>
        </>
      }
    >
      <Stack gap="md">
        <TextField label={t.doc.title} value={title} onChange={setTitle} />
        {rows.map((r, i) => (
          <SignerFields key={r.key} value={r} template={false} roleLabel={r.role || `${i + 1}.`} onChange={(v) => setRows((all) => all.map((x, j) => (j === i ? v : x)))} />
        ))}
        {keys.length ? (
          <Stack gap="sm">
            <Text weight="semibold">{t.doc.values}</Text>
            <Text tone="muted">{t.doc.valuesHint}</Text>
            {keys.some((k) => k.key === GENDER_KEY && !k.label) ? <Text tone="muted">{t.doc.genderHint}</Text> : null}
            {keys.map((k) =>
              k.key === GENDER_KEY && !k.label ? (
                <Select
                  key={k.key}
                  label={t.doc.gender}
                  value={values[k.key] ?? ''}
                  options={[
                    { value: '', label: t.doc.genderOther },
                    { value: 'female', label: t.doc.genderFemale },
                    { value: 'male', label: t.doc.genderMale },
                  ]}
                  onChange={(v) => setValues((all) => ({ ...all, [k.key]: v }))}
                />
              ) : (
                <TextField key={k.key} label={`${k.label ?? k.key}${k.required ? ' *' : ''}`} value={values[k.key] ?? ''} onChange={(v) => setValues((all) => ({ ...all, [k.key]: v }))} />
              ),
            )}
          </Stack>
        ) : null}
      </Stack>
    </Dialog>
  )
}
