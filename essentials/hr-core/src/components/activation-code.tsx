import { useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Button, Canvas, Dialog, Select, Stack, Text } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { SheetProps } from '../canvas/activation-sheet'
import { attempt } from '../hr'
import { textFor, useT, type Language } from '../i18n'

type Code = { code: string; expiresAt: string }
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
 * email, give a new activation code, or sign their phones out (ADR 0063).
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
