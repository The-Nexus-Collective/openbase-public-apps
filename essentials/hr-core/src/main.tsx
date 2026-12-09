import { mountApp } from '@openbase/app-sdk/ui'
import { titles } from './i18n'
import { DocumentsPage } from './pages/documents'
import { ImportPage } from './pages/import'
import { OrgPage } from './pages/org'
import { MovedToOrganisation, OrganisationPage } from './pages/organisation'
import { PeoplePage } from './pages/people'
import { PersonPage } from './pages/person'
import { SettingsPage } from './pages/settings'

mountApp({
  pages: {
    '/': { title: 'People', titles: titles('people'), icon: 'users', component: PeoplePage },
    '/org': { title: 'Org chart', titles: titles('orgChart'), icon: 'users', component: OrgPage },
    '/documents': { title: 'Documents', titles: titles('documents'), icon: 'file', component: DocumentsPage },
    '/organisation': { title: 'Organisation', titles: titles('organisation'), icon: 'building', component: OrganisationPage },
    '/organisation/:tab': { title: 'Organisation', titles: titles('organisation'), icon: 'building', component: OrganisationPage },
    // Teams and locations were pages of their own until 2026-12; their old addresses open the tab.
    '/teams': { title: 'Teams', titles: titles('teams'), icon: 'layers', component: () => <MovedToOrganisation tab="teams" />, nav: false },
    '/locations': { title: 'Locations', titles: titles('locations'), icon: 'map-pin', component: () => <MovedToOrganisation tab="locations" />, nav: false },
    '/settings': { title: 'Settings', titles: titles('settings'), icon: 'settings', component: SettingsPage },
    '/people/:id': { title: 'Person', titles: titles('person'), icon: 'user', component: PersonPage },
    '/import': { title: 'Import', titles: titles('importTitle'), icon: 'upload', component: ImportPage, nav: false },
    '/import/:target': { title: 'Import', titles: titles('importTitle'), icon: 'upload', component: ImportPage },
    '/import/:target/:run': { title: 'Import', titles: titles('importTitle'), icon: 'upload', component: ImportPage },
  },
  // The HR apps that ask for the people HR Core holds (Leave, Payroll data, …) add their navigation here, under HR Core's pages (ADR 0040).
  navigation: () => ({ extensions: true }),
})
