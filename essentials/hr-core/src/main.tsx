import { mountApp, type AppNavigation } from '@openbase/app-sdk/ui'
import { titles, useT } from './i18n'
import { useHrSide } from './hr'
import { DocumentsPage } from './pages/documents'
import { ImportPage } from './pages/import'
import { OrgPage } from './pages/org'
import { MovedToOrganisation, OrganisationPage } from './pages/organisation'
import { PeoplePage } from './pages/people'
import { PersonPage } from './pages/person'
import { SettingsPage } from './pages/settings'

/**
 * Documents across people and the settings are HR's: in the navigation only for HR and the members of an HR team. The
 * HR apps that ask for the people HR Core holds (Leave, Payroll data, …) add their navigation under HR Core's (ADR 0040).
 */
function useNavigation(): AppNavigation {
  const { t } = useT()
  const hrSide = useHrSide()
  return {
    items: hrSide === true
      ? [
          { title: t('documents'), path: '/documents', icon: 'file' },
          { title: t('settings'), path: '/settings', icon: 'settings' },
        ]
      : [],
    extensions: true,
  }
}

mountApp({
  pages: {
    '/': { title: 'People', titles: titles('people'), icon: 'users', component: PeoplePage },
    '/org': { title: 'Org chart', titles: titles('orgChart'), icon: 'hierarchy', component: OrgPage },
    '/organisation': { title: 'Organisation', titles: titles('organisation'), icon: 'building', component: OrganisationPage },
    '/organisation/:tab': { title: 'Organisation', titles: titles('organisation'), icon: 'building', component: OrganisationPage },
    '/documents': { title: 'Documents', titles: titles('documents'), icon: 'file', component: DocumentsPage, nav: false },
    // Teams and locations were pages of their own until 2026-12; their old addresses open the tab.
    '/teams': { title: 'Teams', titles: titles('teams'), icon: 'layers', component: () => <MovedToOrganisation tab="teams" />, nav: false },
    '/locations': { title: 'Locations', titles: titles('locations'), icon: 'map-pin', component: () => <MovedToOrganisation tab="locations" />, nav: false },
    '/settings': { title: 'Settings', titles: titles('settings'), icon: 'settings', component: SettingsPage, nav: false },
    // One part of the settings on its own, opened from the setup checklist.
    '/settings/:part': { title: 'Settings', titles: titles('settings'), icon: 'settings', component: SettingsPage, nav: false },
    '/people/:id': { title: 'Person', titles: titles('person'), icon: 'user', component: PersonPage },
    '/import': { title: 'Import', titles: titles('importTitle'), icon: 'upload', component: ImportPage, nav: false },
    '/import/:target': { title: 'Import', titles: titles('importTitle'), icon: 'upload', component: ImportPage },
    '/import/:target/:run': { title: 'Import', titles: titles('importTitle'), icon: 'upload', component: ImportPage },
  },
  navigation: useNavigation,
})
