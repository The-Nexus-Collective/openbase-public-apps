import { useState } from 'react'
import { OpenBaseError } from '@openbase/app-sdk'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, SegmentedControl, Stack, Text, TextField, notify } from '@openbase/app-sdk/ui'
import app, { LOCALES } from '../../openbase.app'
import { LANGUAGE_NAMES, currentRows, type Translation } from '../../shared/languages'
import type { LandingModel } from '../../shared/render'
import { fill, useStrings } from '../i18n'
import type { EventRow } from './event'

export function LanguagesDialog({ event, onClose }: { event: EventRow; onClose: () => void }) {
  const t = useStrings()
  const labels = t.languages
  const { data, error } = useReadAction<{ model: LandingModel }>(app, 'page', { slug: event.slug }, { collections: ['events', 'ticketTypes'] })
  const edit = useAction(app, 'editTranslations')
  const targets = LOCALES.filter(lang => lang !== event.language)
  const [chosen, setChosen] = useState(targets[0]!)
  const language = targets.includes(chosen) ? chosen : targets[0]!
  const [draft, setDraft] = useState(new Map<string, Translation>())
  const [version, setVersion] = useState<number>()
  const [failure, setFailure] = useState('')
  const rows: Translation[] = data ? currentRows(event.translations, {
    ...data.model, doc: { ...data.model.doc, form: event.registrationForm ?? data.model.doc.form },
  }) : []
  const missing = rows.some(row => targets.some(lang => !row[lang]))
  const working = event.translationStatus === 'working' || event.translationStatus === 'queued'
  const stale = version !== undefined && version !== event.version
  const change = (source: string, value: string) => {
    setVersion(version ?? event.version)
    setDraft(old => new Map(old).set(source, { ...old.get(source), source, [language]: value }))
  }
  const save = async (retry = false) => {
    if (edit.loading || stale) return
    try {
      await edit.run({ event: event.id, version: event.version, ...(!retry && { changes: [...draft.values()] }) })
      void notify(retry ? labels.working : labels.saved)
      onClose()
    } catch (e) {
      setFailure(e instanceof OpenBaseError && e.status === 409 ? labels.stale : t.common.error)
    }
  }
  const valid = draft.size > 0 && [...draft.values()].every(row => Object.values(row).every(value => value.trim() && value.length <= 12000))
  return (
    <Dialog
      open size="lg" title={labels.title} description={labels.hint} onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>{t.common.cancel}</Button>
          <Button variant="primary" loading={edit.loading} disabled={stale || !valid} onPress={() => void save()}>{labels.save}</Button>
        </>
      }
    >
      <Stack gap="md">
        <Text tone="muted" size="sm">{fill(labels.source, { language: LANGUAGE_NAMES[event.language] })}</Text>
        <SegmentedControl
          label={labels.button}
          value={language}
          options={targets.map(lang => ({ value: lang, label: LANGUAGE_NAMES[lang] }))}
          onChange={value => setChosen(targets.find(lang => lang === value) ?? language)}
        />
        {stale || failure || error ? <Banner tone="danger">{stale ? labels.stale : failure || t.common.error}</Banner> : null}
        {!data && !error ? <Text>{t.common.loading}</Text> : null}
        {missing ? (
          <Stack gap="sm">
            <Text tone="muted">{working ? labels.working : event.translationStatus === 'limit' ? labels.limit : labels.missing}</Text>
            {(!working || Date.now() - Date.parse(event.updatedAt) > 180000) && !draft.size ? (
              <Button variant="secondary" loading={edit.loading} onPress={() => void save(true)}>{labels.retry}</Button>
            ) : null}
          </Stack>
        ) : null}
        {rows.map(row => {
          const value = draft.get(row.source)?.[language] ?? row[language] ?? ''
          return (
            <TextField key={row.source} label={row.source} multiline={row.source.length > 65 || value.length > 65}
              value={value} onChange={text => change(row.source, text)} />
          )
        })}
      </Stack>
    </Dialog>
  )
}
