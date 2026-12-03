import { Button, EmptyState, Stack } from '@openbase/app-sdk/ui'
import { emptyItemList, type Filter, type Listable } from './listing'
import type { T } from './i18n'

export function EmptyItemList({ rows, filter, t, openArchive }: {
  rows: Iterable<Listable>; filter: Filter; t: T; openArchive: () => void
}) {
  switch (emptyItemList(rows, filter)) {
    case 'noItems': return <EmptyState icon="document" title={t('noItems')} description={t('noItemsText')} />
    case 'archiveEmpty': return <EmptyState icon="archive" title={t('archiveEmpty')} description={t('archiveEmptyText')} />
    case 'onlyArchived': return <Stack>
      <EmptyState icon="archive" title={t('onlyArchived')} description={t('onlyArchivedText')} />
      <Button icon="archive" onPress={openArchive}>{t('archiveView')}</Button>
    </Stack>
    case 'noMatches': return <EmptyState icon="search" title={t('noMatches')} description={filter.favorites ? t('noMatchesFavorites') : t('noMatchesText')} />
    case 'noFavorites': return <EmptyState icon="star" title={t('noFavorites')} description={t('noFavoritesText')} />
  }
}
