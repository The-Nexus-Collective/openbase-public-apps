import { Button, Dialog, Text } from '@openbase/app-sdk/ui'
import { fill, useStrings, type Strings } from './i18n'
import type { ImportProgress } from './import-notion'

function importProgressText(t: Strings, progress: ImportProgress): string {
  if (progress.phase === 'uploading') return progress.parts ? fill(t.notionUploading, { part: String(progress.uploaded! + 1), parts: String(progress.parts) }) : t.notionPreparing
  if (progress.phase === 'planning' || progress.total === 0) return t.notionReading
  return fill(t.notionProgress, { made: String(progress.made), filled: String(progress.filled), total: String(progress.total) })
}

export function ImportDialogs({ progress, title, onClear, onResume, onDiscard }: { progress: ImportProgress | null; title: string; onClear: () => void; onResume: (id: string) => void; onDiscard: (id: string) => void }) {
  const t = useStrings()
  return (
    <>
      <Dialog open={progress !== null && progress.phase !== 'done' && progress.phase !== 'failed'} title={title} onClose={() => {}}>
        {progress ? <Text>{importProgressText(t, progress)}</Text> : null}
      </Dialog>

      <Dialog
        open={progress?.phase === 'failed'}
        title={t.notionFailed}
        onClose={onClear}
        actions={
          <>
            {progress?.id && progress.made ? (
              <Button variant="danger" onPress={() => onDiscard(progress.id!)}>
                {t.notionDiscard}
              </Button>
            ) : null}
            {progress?.id && progress.resumable ? (
              <Button variant="primary" onPress={() => onResume(progress.id!)}>
                {t.notionResume}
              </Button>
            ) : (
              <Button onPress={onClear}>{t.cancel}</Button>
            )}
          </>
        }
      >
        <Text>{progress?.error ?? t.notionFailed}</Text>
      </Dialog>
    </>
  )
}
