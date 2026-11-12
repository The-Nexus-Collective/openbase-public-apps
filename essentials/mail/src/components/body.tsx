import { useState } from 'react'
import { Button, Canvas, Dialog, Link, Stack, Text } from '@openbase/app-sdk/ui'
import type { T } from '../i18n'

type BodyMessage = { type: 'height'; height: number } | { type: 'link'; href: string }

export function MailBody({ html, text, i18n, onMailto }: { html: string | null; text: string; i18n: T; onMailto: (address: string) => void }) {
  const { t } = i18n
  const [height, setHeight] = useState(160)
  const [link, setLink] = useState<string | null>(null)
  return (
    <>
      <Canvas<{ html: string | null; text: string; labels: { showQuoted: string; imagesBlocked: string } }, BodyMessage>
        entry="body"
        bare
        label={t('conversation')}
        props={{ html, text, labels: { showQuoted: t('showQuoted'), imagesBlocked: t('imagesBlocked') } }}
        height={height}
        onMessage={(m) => {
          if (m.type === 'height') setHeight(Math.max(48, Math.min(20_000, Math.ceil(m.height))))
          else if (m.type === 'link' && /^mailto:/i.test(m.href)) onMailto(decodeURIComponent(m.href.slice(7).split('?')[0] ?? ''))
          else if (m.type === 'link' && /^https?:/i.test(m.href)) setLink(m.href)
        }}
      />
      <Dialog open={link !== null} title={t('openLink')} description={t('openLinkText')} size="sm" onClose={() => setLink(null)}
        actions={<Button onPress={() => setLink(null)}>{t('close')}</Button>}>
        <Stack gap="sm">
          <Text truncate>{link ?? ''}</Text>
          {link ? <Link href={link}>{t('openLink')}</Link> : null}
        </Stack>
      </Dialog>
    </>
  )
}
