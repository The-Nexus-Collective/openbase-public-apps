import { useEffect, useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, Form, List, ListItem, PeopleField, Select, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useT } from '../i18n'
import { categoryName } from '../pages/documents'
import { attemptSign, PlaceholderHelp, signRefusalText, SigningPreview } from './send-to-sign'

type TemplateValue = { key: string; required: boolean; label?: string | null }
type TemplateView = { id: string; title: string; roles: string[]; values: TemplateValue[] }
type Templates = { available: boolean; templates: TemplateView[]; keys: { key: string; label: string | null }[] }
type PlanPerson = { employment: string; employee: string | null; name: string | null; allowed: boolean; values: Record<string, string | null>; missing: string[]; signsAs: 'member' | 'address' | 'none' }
type Plan = { people: PlanPerson[] }
type Outcome = { employment: string; name: string | null; status: 'sent' | 'failed'; code?: string; message?: string; missing?: string[] }
type Result = { sent: number; failed: number; outcomes: Outcome[] }
type SignerForm = { kind: 'self' | 'member' | 'outside'; person: string; name: string; address: string }

export const MAX_SIGN_AT_ONCE = 50

/**
 * "Send to sign" for the people chosen in the list (ADR 0015): one template,
 * one request per person, each filled with that person's values as the
 * sender may read them. Before sending HR sees, per person, what is still
 * missing and who cannot be sent to; after, who was not sent to and why.
 */
export function SendManyDialog({ open, employments, onClose }: { open: boolean; employments: string[]; onClose: () => void }) {
  const { t } = useT()
  const send = useAction(app, 'sendToSignMany')
  const categories = useCollection(app, 'documentCategories', { limit: 100 })
  const templates = useReadAction<Templates>(app, 'signingTemplates', open ? {} : null, { collections: [] })
  const [template, setTemplate] = useState('')
  const [title, setTitle] = useState('')
  const [category, setCategory] = useState('')
  const [shared, setShared] = useState<Record<string, string>>({})
  const [signers, setSigners] = useState<Record<string, SignerForm>>({})
  const [message, setMessage] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const [previewing, setPreviewing] = useState<string | null>(null)
  const tooMany = employments.length > MAX_SIGN_AT_ONCE
  const chosen = templates.data?.templates.find((x) => x.id === template) ?? null
  const plan = useReadAction<Plan>(app, 'signingPlan', open && chosen && !tooMany && employments.length ? { employments, template: chosen.id, ...(category ? { category } : {}) } : null, { collections: ['employments', 'employees', 'personalDetails'] })
  const usable = categories.items.filter((c) => !c.archived)

  useEffect(() => {
    if (!open) return
    setTemplate('')
    setCategory(usable.find((c) => c.system === 'contract')?.id ?? usable[0]?.id ?? '')
    setMessage('')
    setResult(null)
    setPreviewing(null)
    // A fresh form each time the dialog opens.
  }, [open])

  useEffect(() => {
    if (!chosen) return
    setTitle(chosen.title)
    setShared({})
    // The first role is usually the person; the others are members HR picks.
    setSigners(Object.fromEntries(chosen.roles.map((role, i) => [role, { kind: i === 0 ? 'self' : 'member', person: '', name: '', address: '' }])))
  }, [chosen?.id])

  const people = plan.data?.people ?? []
  const selfRoles = chosen ? chosen.roles.filter((r) => signers[r]?.kind === 'self') : []
  const missingOf = (p: PlanPerson) => (chosen ? chosen.values.filter((v) => v.required && !p.values[v.key] && !shared[v.key]?.trim()).map((v) => v.label || v.key) : [])
  const problemOf = (p: PlanPerson): string | null => {
    if (!p.allowed) return t('signNotAllowed')
    if (selfRoles.length && p.signsAs === 'none') return t('signNoAddress')
    const missing = missingOf(p)
    return missing.length ? t('signMissing', { keys: missing.join(', ') }) : null
  }
  // Keys HR Core leaves empty for at least one person: HR gives them once for everyone.
  const common = chosen ? chosen.values.filter((v) => people.some((p) => !p.values[v.key])) : []
  const signerReady = (s: SignerForm | undefined) => Boolean(s && (s.kind === 'self' || (s.kind === 'member' ? s.person : s.name.trim() && s.address.trim())))
  const readyCount = people.filter((p) => !problemOf(p)).length
  const ready = Boolean(chosen && chosen.roles.length && category && title.trim() && !tooMany && readyCount > 0 && chosen.roles.every((r) => signerReady(signers[r])))

  async function submit() {
    if (!chosen) return
    await attemptSign(t, async () => {
      const done = (await send.run({
        employments: people.filter((p) => !problemOf(p)).map((p) => p.employment),
        template: chosen.id,
        category,
        title: title.trim(),
        values: Object.fromEntries(Object.entries(shared).filter(([, v]) => v.trim())),
        signers: chosen.roles.map((role) => {
          const s = signers[role]!
          return s.kind === 'self' ? { role, self: true } : s.kind === 'member' ? { role, person: s.person } : { role, name: s.name.trim(), address: s.address.trim() }
        }),
        ...(message.trim() ? { message: message.trim() } : {}),
      })) as Result
      setResult(done)
    })
  }

  const setSigner = (role: string, patch: Partial<SignerForm>) => setSigners((all) => ({ ...all, [role]: { ...(all[role] ?? { kind: 'member', person: '', name: '', address: '' }), ...patch } }))

  if (result) {
    const failed = result.outcomes.filter((o) => o.status === 'failed')
    return (
      <Dialog open={open} title={t('sendToSign')} onClose={onClose} actions={<Button variant="primary" onPress={onClose}>{t('signDone')}</Button>}>
        <Stack gap="md">
          <Banner tone={failed.length ? 'warning' : 'success'}>{[t('signSentCount', { n: result.sent }), failed.length ? t('signFailedCount', { n: failed.length }) : null].filter(Boolean).join(' · ')}</Banner>
          {failed.length ? (
            <List>
              {failed.map((o) => (
                <ListItem key={o.employment} icon="warning" title={o.name ?? '—'} subtitle={signRefusalText(t, o)} />
              ))}
            </List>
          ) : null}
        </Stack>
      </Dialog>
    )
  }

  return (
    <Dialog
      open={open}
      title={t('sendToSign')}
      description={t('signManyHint', { n: employments.length })}
      size="lg"
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" disabled={!ready} loading={send.loading}>
            {chosen && people.length ? t('signSendTo', { n: readyCount }) : t('sendSigning')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          {tooMany ? <Banner tone="warning">{t('signTooMany', { n: MAX_SIGN_AT_ONCE })}</Banner> : null}
          {templates.data && !templates.data.available ? <Banner tone="info">{t('noSigningApp')}</Banner> : null}
          {templates.data?.available && !templates.data.templates.length ? <Banner tone="info">{t('noSigningTemplates')}</Banner> : null}
          {templates.data?.templates.length ? <Select label={t('signingTemplate')} value={template} placeholder={t('chooseTemplate')} options={templates.data.templates.map((x) => ({ value: x.id, label: x.title }))} onChange={setTemplate} /> : null}
          {chosen && !chosen.roles.length ? <Banner tone="warning">{t('signTemplateNoSigner')}</Banner> : null}
          {chosen?.roles.length ? (
            <>
              <TextField label={t('title')} value={title} onChange={setTitle} required />
              <Select label={t('filesInto')} value={category} options={usable.map((c) => ({ value: c.id, label: categoryName(t, { system: c.system ?? null, name: c.name ?? null }) }))} onChange={setCategory} />
              <Text weight="medium">{t('signers')}</Text>
              {chosen.roles.map((role) => {
                const s = signers[role]
                return (
                  <Stack key={role} gap="sm">
                    <Select
                      label={role}
                      value={s?.kind ?? 'member'}
                      options={[
                        { value: 'self', label: t('signerSelf') },
                        { value: 'member', label: t('signerMember') },
                        { value: 'outside', label: t('signerOutside') },
                      ]}
                      onChange={(v) => setSigner(role, { kind: v as SignerForm['kind'] })}
                    />
                    {s?.kind === 'outside' ? (
                      <>
                        <TextField label={t('name')} value={s.name} onChange={(v) => setSigner(role, { name: v })} required />
                        <TextField label={t('signerEmail')} type="email" value={s.address} onChange={(v) => setSigner(role, { address: v })} required />
                      </>
                    ) : s?.kind === 'member' ? (
                      <PeopleField label={t('signerWho')} value={s.person ? [s.person] : []} onChange={(ids: string[]) => setSigner(role, { person: ids[ids.length - 1] ?? '' })} />
                    ) : null}
                  </Stack>
                )
              })}
              {common.length ? (
                <>
                  <Text weight="medium">{t('signValuesForEveryone')}</Text>
                  <Text tone="muted">{t('signValuesForEveryoneHint')}</Text>
                  {common.map((v) => (
                    <TextField key={v.key} label={v.label || v.key} value={shared[v.key] ?? ''} description={v.label ? v.key : undefined} onChange={(x) => setShared((all) => ({ ...all, [v.key]: x }))} />
                  ))}
                </>
              ) : null}
              <TextField label={t('signingMessage')} multiline value={message} onChange={setMessage} />
              <Text weight="medium">{t('signPeople')}</Text>
              <List>
                {people.map((p) => {
                  const problem = problemOf(p)
                  return (
                    <ListItem
                      key={p.employment}
                      icon={problem ? 'warning' : 'check'}
                      title={p.name ?? '—'}
                      subtitle={problem ?? t('signReady')}
                      quiet={Boolean(problem)}
                      menu={p.allowed ? [{ id: 'preview', label: t('signPreview'), icon: 'eye' }] : undefined}
                      onMenuSelect={() => setPreviewing(p.employment)}
                    />
                  )
                })}
              </List>
              {previewing && people.some((p) => p.employment === previewing) ? (
                <SigningPreview
                  key={`${previewing}:${chosen.id}`}
                  autoStart
                  title={t('signPreviewOf', { name: people.find((p) => p.employment === previewing)?.name ?? '—' })}
                  input={{ employment: previewing, template: chosen.id, ...(category ? { category } : {}), defaults: Object.fromEntries(Object.entries(shared).filter(([, v]) => v.trim())) }}
                />
              ) : null}
            </>
          ) : null}
          {templates.data?.keys.length ? <PlaceholderHelp keys={templates.data.keys} /> : null}
        </Stack>
      </Form>
    </Dialog>
  )
}
