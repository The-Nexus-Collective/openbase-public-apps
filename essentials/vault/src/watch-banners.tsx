import { Banner, Button, Stack, Text, type MenuEntry } from '@openbase/app-sdk/ui'
import type { Contents } from './item'
import { ISSUES, ignoredAlerts, itemIssues, siteHost, today, type Found, type Issue, type Watched } from './watchtower'
import { localDate } from './field-kinds'
import type { Key, T } from './i18n'

const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1)
export const ISSUE_ICONS: Record<Issue, string> = { weak: 'unlock', reused: 'refresh', unsecured: 'globe', twoFactorAvailable: 'lock', passkeyAvailable: 'user', weakBesidePasskey: 'unlock', expired: 'calendar', expiring: 'clock', duplicates: 'copy' }
export const issueTitle = (issue: string, t: T) => ((ISSUES as readonly string[]).includes(issue) ? t(`watch${capital(issue)}` as Key) : issue)

export function watchNote(w: Pick<Watched<unknown>, 'issue' | 'date' | 'group'>, locale: string, t: T): string {
  switch (w.issue) {
    case 'reused': case 'duplicates': return t('watchGroup', { group: (w.group + 1).toLocaleString(locale) })
    case 'expired': return t('watchNoteExpired', { date: localDate(w.date, locale) })
    case 'expiring': return t('watchNoteExpiring', { date: localDate(w.date, locale) })
    case 'twoFactorAvailable': return t('watchNoteTwoFactorAvailable')
    case 'passkeyAvailable': return t('watchNotePasskeyAvailable')
    case 'weakBesidePasskey': return t('watchNoteWeakBesidePasskey')
    default: return ''
  }
}

export function watchMenu(ignored: boolean, editable: boolean, t: T): MenuEntry[] {
  return [
    { id: 'open', label: t('watchOpenItem'), icon: 'external' },
    { type: 'separator' },
    ...(ignored
      ? [{ id: 'restore', label: t('watchRestore'), icon: 'restore', disabled: !editable }, { id: 'restoreAll', label: t('watchRestoreAll'), icon: 'restore', disabled: !editable }]
      : [{ id: 'ignore', label: t('watchIgnore'), icon: 'eye-off', disabled: !editable }, { id: 'ignoreAll', label: t('watchIgnoreAll'), icon: 'eye-off', disabled: !editable }]),
  ]
}

const TONES: Record<Issue, 'danger' | 'warning' | 'info'> = { weak: 'warning', reused: 'warning', unsecured: 'warning', twoFactorAvailable: 'info', passkeyAvailable: 'info', weakBesidePasskey: 'warning', expired: 'danger', expiring: 'warning', duplicates: 'info' }
const CHANGES_PASSWORD: Issue[] = ['weak', 'weakBesidePasskey']
const OPENS_WEBSITE: Issue[] = ['unsecured', 'passkeyAvailable']

export function websiteOf(content: Pick<Contents, 'url' | 'urls'>): string | null {
  const url = [content.url, ...content.urls.map((link) => link.url)].map((text) => text.trim()).find((text) => siteHost(text))
  return url ? (url.includes('://') ? url : `https://${url}`) : null
}

export function shownIssues(content: Contents, now: number): Found[] {
  const ignored = ignoredAlerts(content)
  return itemIssues(content, now).filter((found) => !ignored.includes(found.issue))
}

type Props = { content: Contents; canEdit: boolean; busy: boolean; locale: string; t: T; onIgnore: (alerts: string[], ignoring: boolean) => void; onOpen: () => void }

export function WatchBanners({ content, canEdit, busy, locale, t, onIgnore, onOpen }: Props) {
  const found = shownIssues(content, today())
  const ignored = ignoredAlerts(content)
  const website = websiteOf(content)
  return <>
    {found.map((f) => <Banner key={f.issue} tone={TONES[f.issue]} title={t(`watchBadge${capital(f.issue)}` as Key)}><Stack gap="sm">
      {watchNote({ ...f, group: 0 }, locale, t) && <Text>{watchNote({ ...f, group: 0 }, locale, t)}</Text>}
      <Stack direction="horizontal" wrap>
        {f.issue === 'twoFactorAvailable' && (f.link || website) && <Button icon="external" href={f.link || website!} onPress={onOpen}>{t('watchSetUpTwoFactor')}</Button>}
        {CHANGES_PASSWORD.includes(f.issue) && website && <Button icon="external" href={website} onPress={onOpen}>{t('watchChangePassword')}</Button>}
        {OPENS_WEBSITE.includes(f.issue) && website && <Button icon="external" href={website} onPress={onOpen}>{t('watchOpenWebsite')}</Button>}
        {canEdit && <Button icon="eye-off" disabled={busy} onPress={() => onIgnore([f.issue], true)}>{t('watchIgnore')}</Button>}
      </Stack>
      {f.issue === 'twoFactorAvailable' && <Text size="sm" tone="muted">{t('watchTwoFactorSource')}</Text>}
      {f.issue === 'passkeyAvailable' && <Text size="sm" tone="muted">{t('watchPasskeySource')}</Text>}
    </Stack></Banner>)}
    {ignored.length > 0 && <Banner tone="info"><Stack direction="horizontal" wrap align="center" justify="between">
      <Text>{t('watchIgnoredOnItem', { alerts: ignored.map((issue) => issueTitle(issue, t)).join(', ') })}</Text>
      {canEdit && <Button icon="restore" disabled={busy} onPress={() => onIgnore(ignored, false)}>{t('watchRestoreAll')}</Button>}
    </Stack></Banner>}
  </>
}
