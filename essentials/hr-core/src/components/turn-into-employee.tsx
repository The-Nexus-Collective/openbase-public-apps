import { useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, Select, Stack, Text } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { attempt } from '../hr'
import { useT } from '../i18n'

type Result = { person: string; status: 'changed'; code?: string; expiresAt?: string } | { person: string; status: 'confirming'; expiresAt: string } | { person: string; status: 'in_workspace' | 'failed' }
type Delivery = 'return' | 'mail'

/**
 * "Turn into employee" (O3): HR makes the guest a future employee was before
 * the start a member who signs in with the work email, and gets the code for
 * the first sign-in, or has it mailed to the private email.
 */
export function TurnIntoEmployee({ person, onChanged }: { person: { id: string; account?: string | null; workEmail?: string | null }; onChanged: () => void }) {
  const { t, locale } = useT()
  const turn = useAction<Result>(app, 'turnIntoEmployee')
  const [open, setOpen] = useState(false)
  const [delivery, setDelivery] = useState<Delivery>('return')
  const [result, setResult] = useState<Result | null>(null)
  if (person.account || !person.workEmail) return null
  const until = (iso: string | undefined) => (iso ? new Intl.DateTimeFormat(locale, { dateStyle: 'long' }).format(new Date(iso)) : '')
  const close = () => {
    setOpen(false)
    setResult(null)
  }
  async function run() {
    const out: { r?: Result } = {}
    const ok = await attempt(async () => {
      out.r = await turn.run({ employee: person.id, code: delivery })
    })
    if (ok && out.r) {
      setResult(out.r)
      onChanged()
    }
  }
  return (
    <>
      <Button onPress={() => setOpen(true)}>{t('turnIntoEmployee')}</Button>
      <Dialog
        open={open}
        title={t('turnIntoEmployee')}
        description={t('turnIntoEmployeeHint')}
        onClose={close}
        actions={
          result ? (
            <Button variant="primary" onPress={close}>{t('done')}</Button>
          ) : (
            <>
              <Button onPress={close}>{t('cancel')}</Button>
              <Button variant="primary" loading={turn.loading} onPress={() => void run()}>{t('turnIntoEmployee')}</Button>
            </>
          )
        }
      >
        {result ? (
          <Stack gap="md">
            {result.status === 'changed' && result.code ? (
              <>
                <Text tone="muted">{t('turnCodeShown', { date: until(result.expiresAt) })}</Text>
                <Text size="lg" weight="medium">{result.code}</Text>
              </>
            ) : null}
            {result.status === 'changed' && !result.code ? <Banner tone="success" title={t('turnChanged')}>{t('turnChangedMailed')}</Banner> : null}
            {result.status === 'confirming' ? <Banner tone="info" title={t('turnConfirming')}>{t('turnConfirmingHint', { date: until(result.expiresAt) })}</Banner> : null}
            {result.status === 'in_workspace' ? <Banner tone="warning" title={t('turnInWorkspace')} /> : null}
            {result.status === 'failed' ? <Banner tone="danger" title={t('turnFailed')} /> : null}
          </Stack>
        ) : (
          <Select
            label={t('turnCode')}
            value={delivery}
            options={[
              { value: 'return', label: t('turnCode_return') },
              { value: 'mail', label: t('turnCode_mail') },
            ]}
            onChange={(v) => setDelivery(v as Delivery)}
          />
        )}
      </Dialog>
    </>
  )
}
