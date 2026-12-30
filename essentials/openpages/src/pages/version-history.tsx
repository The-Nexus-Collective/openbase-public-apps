import { useEffect, useMemo, useState } from 'react'
import type { FileRef, FileVersion } from '@openbase/app-sdk'
import { useClient, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Button, Canvas, Dialog, EmptyState, List, ListItem, Menu, notify, Pane, Select, Split, Stack, Text, TextField, Toggle } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useCall } from '../call'
import type { PageVersion, VersionDiff } from '../../server/versions'
import type { ReaderMessage, ReaderProps } from '../canvas/reader'
import { fill, useDate, useStrings } from '../i18n'
import { downloadFile } from './download'
import { errorText } from '../shared'
import { aboutPages } from '../live-touches'

export const VERSION_GROUPS = ['1m', '15m', '1h', 'bookmarks'] as const
export type VersionGroup = (typeof VERSION_GROUPS)[number]
const GROUP_LABELS = { '1m': 'group_1m', '15m': 'group_15m', '1h': 'group_1h', bookmarks: 'group_bookmarks' } as const
const WINDOW_MS: Record<Exclude<VersionGroup, 'bookmarks'>, number> = { '1m': 60_000, '15m': 900_000, '1h': 3_600_000 }

export type VersionRow = { id: string; at: string; by: string | null; current: boolean; name: string | null; people: string[]; count: number }

export function groupVersions(versions: PageVersion[], by: VersionGroup): VersionRow[] {
  if (by === 'bookmarks') return versions.filter((v) => v.name || v.current).map((v) => ({ ...v, people: v.by ? [v.by] : [], count: 1 }))
  const out: VersionRow[] = []
  for (const v of versions) {
    const last = out.at(-1)
    if (last && !v.name && !last.current && Date.parse(last.at) - Date.parse(v.at) < WINDOW_MS[by]) {
      last.count++
      if (v.by && !last.people.includes(v.by)) last.people.push(v.by)
      continue
    }
    out.push({ ...v, people: v.by ? [v.by] : [], count: 1 })
  }
  return out
}

export function VersionHistory(props: { open: boolean; page: string; start: string | null; files: FileRef[]; mayChange: boolean; mayRestore: boolean; onClose: () => void; onRestore: (file: FileRef) => void }) {
  const t = useStrings()
  const date = useDate()
  const client = useClient(app)
  const history = useReadAction<{ versions: PageVersion[] }>(app, 'versionHistory', props.open ? { page: props.page } : null, { collections: ['versionNames', 'pages'], touches: aboutPages([props.page]) })
  const name = useCall('nameVersion')
  const [group, setGroup] = useState<VersionGroup>('15m')
  const [chosen, setChosen] = useState<string | null>(null)
  const [step, setStep] = useState(0)
  const [naming, setNaming] = useState<{ file: string; name: string } | null>(null)
  const [against, setAgainst] = useState<string>('')
  const [showDiff, setShowDiff] = useState(false)
  const [refs, setRefs] = useState<FileVersion[]>([])
  const versions = history.data?.versions ?? []
  const rows = useMemo(() => groupVersions(versions, group), [versions, group])
  const selected = chosen ?? props.start ?? rows[0]?.id ?? null
  const comparedTo = against && against !== selected ? against : null
  const diff = useReadAction<VersionDiff>(app, 'versionDiff', props.open && selected ? { page: props.page, file: selected, ...(comparedTo ? { before: comparedTo } : {}) } : null, { collections: ['pages'], touches: (c) => c.id === props.page })
  const people = usePeople(app, { ids: [...new Set(versions.map((v) => v.by).filter((b): b is string => Boolean(b)))] })

  useEffect(() => {
    if (!props.open) return
    setChosen(props.start)
    let live = true
    void client.files.versions({ collection: 'pages', id: props.page, field: 'content' }).then((list) => live && setRefs(list), () => live && setRefs([]))
    return () => {
      live = false
    }
  }, [props.open, props.page, props.start])
  useEffect(() => setStep(0), [selected, comparedTo])

  const version = versions.find((v) => v.id === selected) ?? null
  const file = refs.find((r) => r.id === selected) ?? null
  const changed = diff.data?.changed ?? []
  const at = changed.length ? Math.min(step, changed.length - 1) : 0

  const saveName = async () => {
    if (!naming) return
    try {
      await name.run({ page: props.page, file: naming.file, name: naming.name })
      setNaming(null)
      await history.refresh()
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  return (
    <Dialog open={props.open} title={t.versionHistory} size="xl" expanded onClose={props.onClose}>
      <Split sizes={[32, 68]}>
        <Pane label={t.versionHistory}>
          <Stack gap="sm">
            <Select
              label={t.groupChanges}
              value={group}
              options={VERSION_GROUPS.map((g) => ({ value: g, label: t[GROUP_LABELS[g]] }))}
              onChange={(v) => setGroup(VERSION_GROUPS.find((g) => g === v) ?? '15m')}
            />
            {rows.length ? (
              <List>
                {rows.map((r) => (
                  <ListItem
                    key={r.id}
                    icon={r.name ? 'star' : 'history'}
                    title={r.name ?? date(r.at)}
                    subtitle={[r.name ? date(r.at) : null, r.people.map((p) => people.name(p)).join(', ') || null, r.count > 1 ? fill(t.versionsInGroup, { n: r.count }) : null].filter(Boolean).join(' · ')}
                    meta={r.current ? t.currentVersion : undefined}
                    selected={r.id === selected}
                    onPress={() => setChosen(r.id)}
                    menu={props.mayChange ? [{ id: 'name', label: r.name ? t.renameVersion : t.nameVersion, icon: 'star' }, ...(r.name ? [{ id: 'unname', label: t.removeVersionName, icon: 'x' }] : [])] : undefined}
                    onMenuSelect={(choice) => {
                      if (choice === 'name') setNaming({ file: r.id, name: r.name ?? '' })
                      if (choice === 'unname') void name.run({ page: props.page, file: r.id, name: '' }).then(() => history.refresh(), (err: unknown) => void notify(errorText(err, t)))
                    }}
                  />
                ))}
              </List>
            ) : (
              <EmptyState icon="history" title={history.data ? t.noVersions : t.loading} />
            )}
          </Stack>
        </Pane>
        <Pane label={t.versionShown}>
          <Stack gap="sm">
            <Stack direction="horizontal" gap="sm">
              {version?.current ? <Badge tone="info">{t.currentVersion}</Badge> : null}
              {version?.name ? <Badge>{version.name}</Badge> : null}
              <Text tone="muted" size="sm">{changed.length ? fill(t.changeStep, { at: at + 1, n: changed.length }) : diff.data ? t.noChanges : ''}</Text>
              <Button size="sm" variant="ghost" icon="chevron-up" disabled={at <= 0} onPress={() => setStep(at - 1)}>
                {t.previousChange}
              </Button>
              <Button size="sm" variant="ghost" icon="chevron-down" disabled={at >= changed.length - 1} onPress={() => setStep(at + 1)}>
                {t.nextChange}
              </Button>
              {diff.data ? (
                <Menu
                  label={t.copyFromVersion}
                  icon="copy"
                  variant="ghost"
                  size="sm"
                  items={[
                    { id: 'all', label: t.copyVersionAll, icon: 'copy', copy: diff.data.markdown },
                    ...(diff.data.changedMarkdown ? [{ id: 'changed', label: t.copyVersionChanged, icon: 'copy' as const, copy: diff.data.changedMarkdown }] : []),
                  ]}
                  onSelect={() => {}}
                />
              ) : null}
              <Toggle label={t.showChanges} icon="list" pressed={showDiff} onChange={setShowDiff} />
              {props.mayRestore && version && !version.current && file ? (
                <Button size="sm" variant="primary" icon="restore" onPress={() => props.onRestore(file)}>
                  {t.beginRestore}
                </Button>
              ) : null}
            </Stack>
            <Select
              label={t.compareWith}
              value={comparedTo ?? ''}
              options={[{ value: '', label: t.comparePrevious }, ...versions.filter((v) => v.id !== selected).map((v) => ({ value: v.id, label: v.name ? `${v.name} · ${date(v.at)}` : date(v.at) }))]}
              onChange={setAgainst}
            />
            {showDiff && diff.data ? (
              <Stack gap="xs">
                {diff.data.diff.filter((p) => p.op !== 'same' && p.text.trim()).map((p, n) => (
                  <Text key={n} size="sm" tone={p.op === 'added' ? 'success' : 'danger'}>{`${p.op === 'added' ? '+' : '−'} ${p.text.trim()}`}</Text>
                ))}
                {diff.data.removed ? <Text size="sm" tone="muted">{fill(t.blocksRemoved, { n: diff.data.removed })}</Text> : null}
              </Stack>
            ) : null}
            {file ? (
              <Canvas<ReaderProps, ReaderMessage>
                key={file.id}
                entry="reader"
                fill
                bare
                label={t.versionShown}
                props={{ content: file, outlined: changed, focus: changed[at] ? { block: changed[at]!, at } : null }}
                files={[file, ...props.files]}
                onMessage={(message) => message.type === 'download' && void downloadFile(message.file, t)}
              />
            ) : (
              <Text tone="muted">{t.loading}</Text>
            )}
          </Stack>
        </Pane>
      </Split>
      <Dialog
        open={naming !== null}
        title={t.nameVersion}
        size="sm"
        onClose={() => setNaming(null)}
        actions={
          <Button variant="primary" onPress={() => void saveName()}>
            {t.save}
          </Button>
        }
      >
        <TextField label={t.versionName} value={naming?.name ?? ''} onChange={(value) => setNaming((now) => (now ? { ...now, name: value } : now))} />
      </Dialog>
    </Dialog>
  )
}
