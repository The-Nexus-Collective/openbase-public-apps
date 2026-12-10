import { mountCanvas } from '@openbase/app-sdk/canvas'
import { Component, lazy, Suspense, type ComponentType, type ReactElement, type ReactNode } from 'react'
import { keepStorageUsable } from './storage'

const ENTRIES = {
  editor: () => import('./editor').then((m) => ({ default: m.Editor })),
  reader: () => import('./reader').then((m) => ({ default: m.Reader })),
  chart: () => import('./chart').then((m) => ({ default: m.ChartView })),
  dashboard: () => import('./dashboard').then((m) => ({ default: m.DashboardView })),
}

const FAILED = {
  de: { text: 'Dieser Teil der Seite konnte nicht geladen werden.', reload: 'Neu laden' },
  en: { text: 'This part of the page could not load.', reload: 'Reload' },
  nb: { text: 'Denne delen av siden kunne ikke lastes.', reload: 'Last inn på nytt' },
  pl: { text: 'Nie udało się wczytać tej części strony.', reload: 'Wczytaj ponownie' },
}

class Failed extends Component<{ locale: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    const words = FAILED[this.props.locale.slice(0, 2).toLowerCase() as keyof typeof FAILED] ?? FAILED.en
    return (
      <p className="page-note">
        {words.text}{' '}
        <button type="button" onClick={() => window.location.reload()}>
          {words.reload}
        </button>
      </p>
    )
  }
}

function later<P extends { context: { locale: string } }>(load: () => Promise<{ default: ComponentType<P> }>): (props: P) => ReactElement {
  const Entry = lazy(load)
  return (props: P) => (
    <Failed locale={props.context.locale}>
      <Suspense fallback={null}>
        <Entry {...props} />
      </Suspense>
    </Failed>
  )
}

keepStorageUsable(window)

const asked = new URLSearchParams(window.location.hash.slice(1)).get('entry')
if (asked && Object.hasOwn(ENTRIES, asked)) void ENTRIES[asked as keyof typeof ENTRIES]().catch(() => {})

mountCanvas({ editor: later(ENTRIES.editor), reader: later(ENTRIES.reader), chart: later(ENTRIES.chart), dashboard: later(ENTRIES.dashboard) })
