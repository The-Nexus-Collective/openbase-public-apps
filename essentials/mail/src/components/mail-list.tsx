import { Button, EmptyState, List, ListItem, Stack, useShellContext, type MenuEntry } from '@openbase/app-sdk/ui'
import type { Account, Person, Summary } from '../../shared/mail'
import type { T } from '../i18n'
import { folderName, keyOf, personName, senderLine, shortDate, subjectOf, useMailActions, type Conversation } from '../mail'

export type ListProps = {
  items: Conversation[]
  account: Account | undefined
  /** The open mail; the conversation holding it is highlighted. */
  selected: string | null
  checked: string[]
  onCheck: (ids: string[]) => void
  onOpen: (c: Conversation) => void
  compact: boolean
  loading: boolean
  next: number | null
  onLoadMore?: () => void
  empty: { title: string; description: string; icon: string }
  i18n: T
}

export function itemMenu(s: Summary, account: Account | undefined, t: T['t']): MenuEntry[] {
  const folder = account?.folders.find((x) => x.id === s.mailbox)
  const role = folder?.role
  const targets = (account?.folders ?? []).filter((x) => x.id !== s.mailbox && x.role !== 'drafts' && x.role !== 'trash')
  const entries: MenuEntry[] = [
    { id: s.seen ? 'unread' : 'read', label: s.seen ? t('markUnread') : t('markRead'), icon: s.seen ? 'eye-off' : 'eye', swipe: 'leading' },
    { id: s.flagged ? 'unstar' : 'star', label: s.flagged ? t('unstar') : t('star'), icon: s.flagged ? 'star-filled' : 'star', shortcut: 'S' },
  ]
  if (role !== 'archive' && role !== 'drafts') entries.push({ id: 'archive', label: t('archiveAction'), icon: 'archive', shortcut: 'E', swipe: 'trailing' })
  if (role === 'archive' || role === 'junk' || role === 'trash') entries.push({ id: 'inbox', label: t('moveToInbox'), icon: 'inbox' })
  if (targets.length) entries.push({ id: 'move', label: t('moveTo'), icon: 'move', items: targets.map((x) => ({ id: `move:${x.id}`, label: folderName(x, t) })) })
  if (role !== 'junk' && role !== 'drafts' && role !== 'sent') entries.push({ id: 'spam', label: t('spam'), icon: 'filter' })
  entries.push({ type: 'separator' })
  entries.push({ id: 'delete', label: role === 'trash' ? t('deleteForever') : t('deleteAction'), icon: 'trash', tone: 'danger', shortcut: '#' })
  return entries
}

/** Who wrote in the conversation, oldest first, and how many mails it has. */
function sendersLine(c: Conversation, account: Account | undefined, t: T['t']): string {
  if (c.members.length === 1) return senderLine(c.lead, account, t)
  const mine = new Set((account?.addresses ?? []).map((a) => a.toLowerCase()))
  const names: string[] = []
  for (const s of [...c.members].reverse()) {
    const p = s.from[0]
    const name = !p ? t('unknownSender') : mine.has(p.address.toLowerCase()) ? t('me') : (p.name || p.address).split(/\s+/)[0]!
    if (!names.includes(name)) names.push(name)
  }
  const shown = names.length > 3 ? [names[0]!, '…', ...names.slice(-2)] : names
  return `${shown.join(', ')} (${c.members.length})`
}

/** Whose face stands for a mail: the sender, or the first recipient of mail the person sent. */
function avatarOf(s: Summary, account: Account | undefined): Person | undefined {
  const mine = new Set((account?.addresses ?? []).map((a) => a.toLowerCase()))
  const sender = s.from[0]
  return sender && mine.has(sender.address.toLowerCase()) ? (s.to[0] ?? sender) : sender
}

const QUICK = ['archive', 'delete', 'read', 'unread', 'star', 'unstar']

export function useItemActions(account: Account | undefined, i18n: T) {
  const actions = useMailActions(i18n.t)
  return async function run(id: string, items: Summary[]) {
    const byRole = (role: string) => account?.folders.find((x) => x.role === role)
    if (id === 'read') return actions.markRead(items, true)
    if (id === 'unread') return actions.markRead(items, false)
    if (id === 'star') return actions.star(items, true)
    if (id === 'unstar') return actions.star(items, false)
    if (id === 'delete') return actions.trash(items, account)
    if (id === 'archive') {
      const archive = byRole('archive')
      if (archive) return actions.moveTo(items, archive, 'archived')
    }
    if (id === 'inbox') {
      const inbox = byRole('inbox')
      if (inbox) return actions.moveTo(items, inbox, 'moved')
    }
    if (id === 'spam') {
      const junk = byRole('junk')
      if (junk) return actions.moveTo(items, junk, 'markedSpam')
    }
    if (id.startsWith('move:')) {
      const to = account?.folders.find((x) => x.id === id.slice(5))
      if (to) return actions.moveTo(items, to, 'moved')
    }
  }
}

export function MailList(props: ListProps) {
  const { items, account, selected, checked, onCheck, onOpen, compact, loading, next, onLoadMore, empty, i18n } = props
  const { t, locale } = i18n
  const { formFactor } = useShellContext()
  const run = useItemActions(account, i18n)
  const desktop = formFactor !== 'phone'

  if (!loading && !items.length) return <EmptyState icon={empty.icon} title={empty.title} description={empty.description} />

  return (
    <Stack gap="sm">
      <List>
        {items.map((c) => {
          const s = c.lead
          const subject = subjectOf(s, t)
          const labels = s.labels.length ? ` · ${s.labels.join(', ')}` : ''
          const unread = c.members.some((m) => !m.seen)
          const flagged = c.members.some((m) => m.flagged)
          const attached = c.members.some((m) => m.hasAttachments)
          const lead = { ...s, seen: !unread, flagged }
          const scope = (id: string) => (id === 'star' || id === 'unstar' ? [s] : c.members)
          return (
            <ListItem
              key={c.key}
              title={sendersLine(c, account, t)}
              avatar={{ name: personName(avatarOf(lead, account)) || '?' }}
              subtitle={`${subject}${labels}`}
              preview={compact ? '' : s.preview}
              meta={`${s.folder ? `${s.folder} · ` : ''}${shortDate(s.date, locale)}`}
              unread={unread}
              selected={selected !== null && c.members.some((m) => keyOf(m) === selected)}
              marker={flagged ? 'star-filled' : attached ? 'paperclip' : s.answered ? 'reply' : undefined}
              markerLabel={flagged ? t('starred') : attached ? t('attachments') : s.answered ? t('reply') : undefined}
              selectable={desktop}
              checked={checked.includes(c.key)}
              onCheckChange={(on) => onCheck(on ? [...checked, c.key] : checked.filter((k) => k !== c.key))}
              menu={itemMenu(lead, account, t)}
              quickActions={QUICK}
              onMenuSelect={(id) => void run(id, scope(id))}
              drag={{ type: 'mail', data: c.key }}
              onPress={() => onOpen(c)}
            />
          )
        })}
      </List>
      {next && onLoadMore ? (
        <Button variant="ghost" icon="chevron-down" onPress={onLoadMore} disabled={loading}>
          {t('loadMore')}
        </Button>
      ) : null}
    </Stack>
  )
}
