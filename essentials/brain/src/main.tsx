import { mountApp } from '@openbase/app-sdk/ui'
import { AboutPage } from './pages/about'
import { ContributionsPage } from './pages/contributions'
import { JobsPage } from './pages/jobs'
import { KnowledgePage } from './pages/knowledge'
import { PageView } from './pages/page-view'
import { UploadPage } from './pages/upload'
import { titles } from './i18n'

mountApp({
  pages: {
    '/': { title: 'Knowledge', titles: titles('knowledge'), icon: 'layers', component: KnowledgePage, visitors: false },
    '/topics/:id': { title: 'Page', titles: titles('page'), icon: 'document', component: PageView },
    '/upload': { title: 'Add knowledge', titles: titles('upload'), icon: 'upload', component: UploadPage, visitors: false },
    '/contributions': { title: 'Contributions', titles: titles('contributions'), icon: 'list', component: ContributionsPage, visitors: false },
    '/jobs': { title: 'Status', titles: titles('jobs'), icon: 'clock', component: JobsPage, visitors: false },
    '/about': { title: 'About', titles: titles('about'), icon: 'text', component: AboutPage, visitors: false },
  },
})
