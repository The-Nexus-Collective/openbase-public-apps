import { useReadAction } from '@openbase/app-sdk/react'
import { Page, Section } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { FormResult } from '../../server/index'
import { useStrings } from '../i18n'
import { FormFill } from './database-layouts'

export function FormPage({ params }: { params: Record<string, string> }) {
  const t = useStrings()
  const id = params.id ?? ''
  const form = useReadAction<FormResult>(app, 'form', { form: id }, { collections: ['forms'] })
  return (
    <Page title={form.data?.title ?? t.viewForm}>
      <Section>
        <FormFill id={id} t={t} />
      </Section>
    </Page>
  )
}
