import { useEffect } from 'react'
import { useClient } from '@openbase/app-sdk/react'
import { EmptyState, Page, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useStrings } from '../i18n'

type Client = ReturnType<typeof useClient<(typeof app)['collections']>>

function Opening({ id, find }: { id: string; find: (client: Client) => Promise<string | null> }) {
  const t = useStrings()
  const navigate = useNavigate()
  const client = useClient(app)
  useEffect(() => {
    let live = true
    void find(client).then(
      (page) => live && navigate(page ? `/pages/${page}` : '/'),
      () => live && navigate('/'),
    )
    return () => {
      live = false
    }
  }, [client, id])
  return (
    <Page title={t.page}>
      <EmptyState icon="document" title={t.loading} />
    </Page>
  )
}

export function RowOpening({ params }: { params: Record<string, string> }) {
  const id = params.id ?? ''
  return <Opening id={id} find={async (client) => (await client.collection('cells').get(id))?.page ?? null} />
}

export function AddressOpening({ params }: { params: Record<string, string> }) {
  const address = params.address ?? ''
  return <Opening id={address} find={async (client) => (await client.action<{ page: string | null }>('openAddress', { address })).page} />
}
