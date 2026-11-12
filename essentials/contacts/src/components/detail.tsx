import { useMemo } from 'react'
import { useReadAction } from '@openbase/app-sdk/react'
import { Avatar, Badge, Button, EmptyState, Heading, Link, List, ListItem, Menu, Progress, Section, Stack, Text, Tooltip, notify, saveFileDialog, type MenuEntry } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Book, Detail } from '../../shared/contacts'
import { displayName } from '../../shared/vcard'
import { addressLines, birthdayText, errorText, typeLabel, useDelete, useMarks, useVcfExport, type Label } from '../contacts'
import { useT } from '../i18n'

type Ref = { book: string; uid: string }

export function useDetail(ref: Ref | null) {
  return useReadAction<Detail>(app, 'contact', ref, { collections: [] })
}

export function ContactDetail({
  contact,
  books,
  labels,
  onEdit,
  onAddToMine,
  onGone,
}: {
  contact: Ref
  books: Book[]
  labels: Label[]
  onEdit: (d: Detail) => void
  onAddToMine: (d: Detail) => void
  onGone: () => void
}) {
  const { t, locale } = useT()
  const r = useDetail(contact)
  const marks = useMarks()
  const remove = useDelete(t)
  const exportVcf = useVcfExport()
  const d = r.data && r.data.uid === contact.uid && r.data.book === contact.book ? r.data : null
  const book = books.find((b) => b.id === contact.book)
  const mine = marks.of(contact)
  const starred = mine.starred
  const name = d ? displayName(d.card) : ''

  const menu: MenuEntry[] = useMemo(() => {
    if (!d) return []
    const items: MenuEntry[] = []
    if (!d.readOnly && labels.length)
      items.push({ id: 'labels', label: t('manageLabels'), icon: 'tag', items: labels.map((l) => ({ id: `label:${l.id}`, label: l.name, checked: mine.labels.includes(l.id) })) })
    items.push({ id: 'export', label: t('export'), icon: 'download' })
    if (d.card.emails[0]) items.push({ id: 'copy-email', label: t('copyEmail'), icon: 'copy', copy: d.card.emails[0].value })
    items.push({ id: 'share', label: t('copy'), icon: 'share', share: { path: `/c/${encodeURIComponent(d.book)}/${encodeURIComponent(d.uid)}`, title: name } })
    if (!d.readOnly) items.push({ type: 'separator' }, { id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' })
    return items
  }, [d, labels, mine.labels, name, t])

  async function onMenu(id: string) {
    if (!d) return
    try {
      if (id.startsWith('label:')) {
        const label = id.slice(6)
        await marks.label([contact], label, !mine.labels.includes(label))
      }
      if (id === 'export') {
        const n = await exportVcf({ items: [contact] }, `${name || 'Kontakt'}.vcf`, saveFileDialog)
        if (n != null) void notify(t('exported', { n }))
      }
      if (id === 'delete') {
        onGone()
        await remove([contact])
      }
    } catch (err) {
      void notify({ message: errorText(err), tone: 'danger' })
    }
  }

  if (!d) {
    if (r.error) return <EmptyState icon="user" title={t('errorTitle')} description={errorText(r.error)} />
    return <Progress label={t('contacts')} />
  }

  const c = d.card
  const work = [c.title, c.department, c.org].filter(Boolean)
  const empty = !c.emails.length && !c.phones.length && !c.addresses.length && !c.birthday && !c.urls.length
  const labelNames = labels.filter((l) => mine.labels.includes(l.id))

  return (
    <Stack gap="lg">
      <Stack direction="horizontal" gap="md" align="center" wrap>
        <Avatar name={name} size="lg" />
        <Stack gap="xs" grow>
          <Heading>{name}</Heading>
          {c.nickname && <Text tone="muted">„{c.nickname}“</Text>}
          {work.length > 0 && <Text tone="muted">{work.join(' · ')}</Text>}
          {(labelNames.length > 0 || d.readOnly) && (
            <Stack direction="horizontal" gap="xs" wrap>
              {d.readOnly && <Badge tone="info">{t('workspaceMember')}</Badge>}
              {labelNames.map((l) => (
                <Badge key={l.id}>{l.name}</Badge>
              ))}
            </Stack>
          )}
        </Stack>
        <Stack direction="horizontal" gap="xs" align="center">
          {!d.readOnly && (
            <Tooltip text={starred ? t('unstar') : t('star')}>
              <Button variant="ghost" icon={starred ? 'star-filled' : 'star'} label={starred ? t('unstar') : t('star')} onPress={() => void marks.star([contact], !starred).catch((err: unknown) => void notify({ message: errorText(err), tone: 'danger' }))} />
            </Tooltip>
          )}
          {d.readOnly ? (
            <Button variant="primary" icon="add" onPress={() => onAddToMine(d)}>
              {t('addToContacts')}
            </Button>
          ) : (
            <Button variant="secondary" icon="edit" onPress={() => onEdit(d)}>
              {t('edit')}
            </Button>
          )}
          <Menu icon="more" label={t('more')} variant="ghost" align="end" items={menu} onSelect={(id) => void onMenu(id)} />
        </Stack>
      </Stack>

      <Section title={t('contactDetails')}>
        {empty ? (
          <Text tone="muted">—</Text>
        ) : (
          <List>
            {c.emails.map((e, i) => (
              <ListItem
                key={`e${i}`}
                icon="at"
                title={e.value}
                subtitle={typeLabel(t, e.type)}
                menu={[{ id: 'copy', label: t('copyEmail'), icon: 'copy', copy: e.value }]}
              />
            ))}
            {c.phones.map((p, i) => (
              <ListItem
                key={`p${i}`}
                icon="message"
                title={p.value}
                subtitle={typeLabel(t, p.type)}
                menu={[{ id: 'copy', label: t('copyPhone'), icon: 'copy', copy: p.value }]}
              />
            ))}
            {c.addresses.map((a, i) => {
              const lines = addressLines(a)
              return (
                <ListItem
                  key={`a${i}`}
                  icon="pin"
                  title={lines[0] ?? ''}
                  subtitle={[...lines.slice(1), typeLabel(t, a.type)].join(' · ')}
                  menu={[{ id: 'copy', label: t('copyAddress'), icon: 'copy', copy: lines.join('\n') }]}
                />
              )
            })}
            {c.birthday && <ListItem icon="calendar" title={birthdayText(c.birthday, locale, t)} subtitle={t('birthday')} />}
            {c.urls.map((u, i) => (
              <ListItem key={`u${i}`} icon="globe" title={u.value.replace(/^https?:\/\//, '')} subtitle={t('website')} actions={<Link href={u.value}>{t('openWebsite')}</Link>} />
            ))}
          </List>
        )}
      </Section>

      {c.note && (
        <Section title={t('notes')}>
          <Text>{c.note}</Text>
        </Section>
      )}

      {book && (
        <Text tone="muted" size="sm">
          {d.readOnly ? t('directoryHint') : `${t('addressBook')}: ${book.name}${book.own ? '' : ` · ${book.accountName}`} · ${t('phoneSync')}`}
        </Text>
      )}
    </Stack>
  )
}
