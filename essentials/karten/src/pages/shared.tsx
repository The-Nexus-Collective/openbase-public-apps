import { useState } from 'react'
import { OpenBaseError } from '@openbase/app-sdk'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, Canvas, Card, EmptyState, Form, Page, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { CardFace } from '../../shared/face'
import type { SharedCanvasProps } from '../canvas/shared'
import { useStrings } from '../i18n'

type Shared =
  | { locked: true; face: { page: CardFace['page'] | null } }
  | { locked: false; face: CardFace & { message: string }; front: string; logo: string | null; name: string | null; publishedAt: string | null }

/** A card someone shared: anyone with its link opens it without signing in, after the password when it has one. */
export function SharedPage({ params }: { params: Record<string, string> }) {
  const t = useStrings()
  const [password, setPassword] = useState('')
  const [tried, setTried] = useState<string | null>(null)
  const input = { token: params.token ?? '', ...(tried ? { password: tried } : {}) }
  const { data, error, loading } = useReadAction<Shared>(app, 'sharedCard', input, { collections: [] })
  const wrong = !!tried && error instanceof OpenBaseError && error.code === 'wrong_password'
  if (error && !wrong) {
    return (
      <Page title={t.titles.shared}>
        <EmptyState icon="gift" title={t.shared.gone} />
      </Page>
    )
  }
  if (wrong || data?.locked) {
    return (
      <Page title={t.titles.shared} width="default">
        <Card padding="lg">
          <Form onSubmit={() => password && setTried(password)}>
            <Stack gap="md">
              <Text size="lg" weight="semibold">
                {t.shared.locked}
              </Text>
              <Text tone="muted">{t.shared.lockedHint}</Text>
              <TextField label={t.shared.password} type="password" value={password} autoFocus error={wrong ? t.shared.wrong : undefined} onChange={setPassword} />
              <Button type="submit" variant="primary" icon="lock-open" loading={loading} disabled={!password}>{t.shared.unlock}</Button>
            </Stack>
          </Form>
        </Card>
      </Page>
    )
  }
  if (!data) return <Page title={t.titles.shared} width="full" />
  return (
    <Page title={t.titles.shared} width="full">
      <Canvas<SharedCanvasProps>
        entry="shared"
        fill
        bare
        label={t.titles.shared}
        props={{
          front: data.front,
          logo: data.logo,
          face: data.face,
          name: data.name,
          labels: {
            eyebrow: t.shared.eyebrow,
            title: t.shared.title,
            open: t.shared.open,
            openHint: t.shared.openHint,
            loading: t.shared.loading,
            madeForYou: t.shared.madeForYou,
            turn: t.shared.turn,
            front: t.shared.front,
            back: t.shared.back,
            rotate: t.shared.rotate,
            from: t.shared.from,
            to: t.shared.to,
          },
        }}
      />
    </Page>
  )
}

/** The page behind the unsubscribe link of a campaign mail. */
export function UnsubscribePage({ params }: { params: Record<string, string> }) {
  const t = useStrings()
  const unsubscribe = useAction(app, 'unsubscribe')
  const [state, setState] = useState<'ask' | 'done' | 'gone'>('ask')
  return (
    <Page title={t.titles.unsubscribe} width="default">
      <Card padding="lg">
        <Stack gap="md">
          {state === 'ask' ? (
            <>
              <Text size="lg" weight="semibold">
                {t.unsubscribe.title}
              </Text>
              <Text tone="muted">{t.unsubscribe.text}</Text>
              <Button
                variant="primary"
                loading={unsubscribe.loading}
                onPress={() =>
                  void unsubscribe
                    .run({ token: params.token ?? '' })
                    .then(() => setState('done'))
                    .catch(() => setState('gone'))
                }
              >
                {t.unsubscribe.button}
              </Button>
            </>
          ) : (
            <Text>{state === 'done' ? t.unsubscribe.done : t.unsubscribe.gone}</Text>
          )}
        </Stack>
      </Card>
    </Page>
  )
}
