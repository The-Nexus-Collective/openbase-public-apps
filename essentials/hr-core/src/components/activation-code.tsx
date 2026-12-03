import { useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Banner, Button, Canvas, Dialog, Select, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { SheetProps } from '../canvas/activation-sheet'
import { attempt } from '../hr'
import { textFor, useT, type Language } from '../i18n'

type Code = { code: string; expiresAt: string }
type AddressSent = { status: 'sent'; expiresAt: string } | { status: 'in_workspace' | 'failed' }
const LANGUAGES: readonly Language[] = ['en', 'de', 'pl', 'nb']

/** Shows a code once, in the person's language, in a canvas that draws the QR code and prints. */
function CodeSheet({ name, code, language }: { name: string; code: Code; language: Language }) {
  const { t } = useT()
  const tp = textFor(language)
  const until = new Intl.DateTimeFormat(language, { dateStyle: 'long' }).format(new Date(code.expiresAt))
  const props: SheetProps = {
    title: tp('codeSheetTitle', { name }),
    code: code.code,
    link: `openbase://activate?code=${encodeURIComponent(code.code)}`,
    steps: tp('codeSheetSteps'),
    valid: tp('codeSheetValid', { date: until }),
    qrLabel: tp('codeQr'),
    print: t('print'),
  }
  return (
    <Stack gap="md">
      <Text tone="muted">{t('codeOnce')}</Text>
      <Canvas<SheetProps> entry="activationSheet" height={420} label={t('activationCode')} props={props} />
    </Stack>
  )
}

/**
 * On the person page, for HR: create the account of someone without a work
 * email, give a new activation code, sign their phones out, or give the
 * account a mail address later (ADR 0063).
 */
export function PhoneAccess({ person, onChanged }: { person: { id: string; name: string; account?: string | null; workEmail?: string | null }; onChanged: () => void }) {
  const { t, lang } = useT()
  const create = useAction<Code>(app, 'createAccountWithoutMail')
  const issue = useAction<Code>(app, 'issueActivationCode')
  const signOut = useAction<{ phones: number }>(app, 'signOutPhones')
  const [open, setOpen] = useState(false)
  const [language, setLanguage] = useState<Language>(lang)
  const [code, setCode] = useState<Code | null>(null)
  if (person.workEmail && !person.account) return null
  async function run(kind: 'create' | 'issue') {
    const out: { c?: Code } = {}
    const ok = await attempt(async () => {
      out.c = kind === 'create' ? await create.run({ employee: person.id, language }) : await issue.run({ employee: person.id })
    })
    if (ok && out.c) {
      setCode(out.c)
      if (kind === 'create') onChanged()
    }
  }
  return (
    <>
      <Stack direction="horizontal" gap="sm">
        {person.account ? (
          <>
            <Button onPress={() => { setCode(null); setOpen(true) }}>{t('activationCode')}</Button>
            <Button onPress={() => void attempt(() => signOut.run({ employee: person.id }))} loading={signOut.loading}>{t('signOutPhones')}</Button>
            {person.workEmail ? null : <MailAddress person={{ id: person.id, name: person.name }} onChanged={onChanged} />}
          </>
        ) : (
          <Button onPress={() => { setCode(null); setOpen(true) }}>{t('createAccountWithoutMail')}</Button>
        )}
      </Stack>
      <Dialog
        open={open}
        title={person.account ? t('activationCode') : t('createAccountWithoutMail')}
        description={person.account ? t('activationCodeHint') : t('createAccountWithoutMailHint')}
        onClose={() => { setOpen(false); setCode(null) }}
        actions={
          code ? (
            <Button variant="primary" onPress={() => { setOpen(false); setCode(null) }}>{t('done')}</Button>
          ) : (
            <>
              <Button onPress={() => setOpen(false)}>{t('cancel')}</Button>
              <Button variant="primary" loading={create.loading || issue.loading} onPress={() => void run(person.account ? 'issue' : 'create')}>
                {person.account ? t('newActivationCode') : t('createAndShowCode')}
              </Button>
            </>
          )
        }
      >
        {code ? (
          <CodeSheet name={person.name} code={code} language={language} />
        ) : person.account ? null : (
          <Select label={t('inviteLanguage')} value={language} options={LANGUAGES.map((l) => ({ value: l, label: t(`language_${l}`) }))} onChange={(v) => setLanguage(v as Language)} />
        )}
      </Dialog>
    </>
  )
}

/**
 * A person whose account has no mail address gets one: the OS mails a code
 * to it, which they enter in the OpenBase.one app; then they sign in by mail
 * as well and keep their phones. Never a password.
 */
function MailAddress({ person, onChanged }: { person: { id: string; name: string }; onChanged: () => void }) {
  const { t, lang } = useT()
  const add = useAction<AddressSent>(app, 'addMailAddress')
  const [open, setOpen] = useState(false)
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState<AddressSent | null>(null)
  const close = () => { setOpen(false); setEmail(''); setSent(null) }
  async function send() {
    const out: { r?: AddressSent } = {}
    const ok = await attempt(async () => {
      out.r = await add.run({ employee: person.id, email })
    })
    if (ok && out.r) {
      setSent(out.r)
      if (out.r.status === 'sent') onChanged()
    }
  }
  const until = sent?.status === 'sent' ? new Intl.DateTimeFormat(lang, { dateStyle: 'long' }).format(new Date(sent.expiresAt)) : ''
  return (
    <>
      <Button onPress={() => { setSent(null); setOpen(true) }}>{t('addMailAddress')}</Button>
      <Dialog
        open={open}
        title={t('addMailAddress')}
        description={t('addMailAddressHint', { name: person.name })}
        onClose={close}
        actions={
          sent?.status === 'sent' ? (
            <Button variant="primary" onPress={close}>{t('done')}</Button>
          ) : (
            <>
              <Button onPress={close}>{t('cancel')}</Button>
              <Button variant="primary" loading={add.loading} disabled={!email.trim()} onPress={() => void send()}>{t('sendMailCode')}</Button>
            </>
          )
        }
      >
        <Stack gap="md">
          {sent?.status === 'sent' ? <Banner tone="success">{t('mailCodeSent', { name: person.name, date: until })}</Banner> : null}
          {sent?.status === 'in_workspace' ? <Banner tone="warning">{t('mailInWorkspace')}</Banner> : null}
          {sent?.status === 'failed' ? <Banner tone="danger">{t('mailNotSent')}</Banner> : null}
          {sent?.status === 'sent' ? null : <TextField label={t('workEmail')} type="email" value={email} onChange={setEmail} required />}
        </Stack>
      </Dialog>
    </>
  )
}
