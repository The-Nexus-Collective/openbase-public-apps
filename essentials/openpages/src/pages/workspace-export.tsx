import { useState } from 'react'
import { useClient, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, notify, Progress, saveFileDialog, Section, Select, Stack, Text } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useCall } from '../call'
import type { Exported } from '../../server/exporting'
import type { WorkspaceExport } from '../../server/workspace-export'
import { renderDiagram } from '../canvas/mermaid'
import { fill, useDate, useStrings } from '../i18n'

type Format = 'markdown' | 'html'

export function WorkspaceExportSection() {
  const t = useStrings()
  const date = useDate()
  const client = useClient(app)
  const state = useReadAction<WorkspaceExport | null>(app, 'workspaceExport', {}, { collections: ['workspaceExports', 'exportParts'] })
  const start = useCall<WorkspaceExport>('exportWorkspace')
  const [format, setFormat] = useState<Format>('markdown')
  const [saving, setSaving] = useState(false)
  const last = state.data ?? null
  const download = async (file: string) => new Uint8Array(await (await client.files.download(file)).arrayBuffer())

  const begin = async () => {
    try {
      await start.run({})
      await state.refresh()
    } catch (err) {
      void notify(err instanceof Error ? err.message : t.actionFailed)
    }
  }

  const save = async (done: WorkspaceExport) => {
    setSaving(true)
    try {
      const parts: Exported[] = []
      for (const id of done.parts) parts.push(JSON.parse(new TextDecoder().decode(await download(id))) as Exported)
      const { joinParts, pack } = await import('../exporting')
      const packed = await pack(joinParts(parts), format, download, (source) => renderDiagram(source, false))
      const target = await saveFileDialog({ name: packed.name, title: t.exportWorkspaceTitle })
      if (!target) return
      const copy = new Uint8Array(packed.bytes.byteLength)
      copy.set(packed.bytes)
      await client.files.save(new Blob([copy.buffer], { type: packed.type }), target)
      void notify(t.exported)
    } catch (err) {
      void notify(err instanceof Error ? err.message : t.actionFailed)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Section title={t.exportWorkspace} description={t.exportWorkspaceHint}>
      <Stack gap="sm">
        <Select
          label={t.exportFormat}
          value={format}
          options={[
            { value: 'markdown', label: t.exportAsMarkdown },
            { value: 'html', label: t.exportAsHtml },
          ]}
          onChange={(v) => setFormat(v === 'html' ? 'html' : 'markdown')}
        />
        {last?.status === 'running' ? (
          <Progress value={last.done} max={Math.max(last.total, 1)} label={fill(t.exportWorkspaceRunning, { done: last.done, total: last.total })} />
        ) : null}
        {last?.status === 'done' ? <Text tone="muted">{fill(t.exportWorkspaceDone, { total: last.total, date: date(last.at) })}</Text> : null}
        {last?.status === 'done' && last.cut ? <Banner tone="warning">{t.exportWorkspaceCut}</Banner> : null}
        {last?.status === 'failed' ? <Banner tone="danger">{fill(t.exportWorkspaceFailed, { error: last.error ?? t.actionFailed })}</Banner> : null}
        <Stack direction="horizontal" gap="xs">
          {last?.status === 'done' ? (
            <Button variant="primary" icon="download" loading={saving} onPress={() => void save(last)}>
              {t.exportWorkspaceSave}
            </Button>
          ) : null}
          {last?.status !== 'running' ? (
            <Button loading={start.loading} onPress={() => void begin()}>
              {last ? t.exportWorkspaceAgain : t.exportWorkspaceStart}
            </Button>
          ) : null}
        </Stack>
      </Stack>
    </Section>
  )
}
