import { mountApp } from '@openbase/app-sdk/ui'
import { AboutPage } from './pages/about'
import { ContributionsPage } from './pages/contributions'
import { JobsPage } from './pages/jobs'
import { KnowledgePage } from './pages/knowledge'
import { PageView } from './pages/page-view'
import { UploadPage } from './pages/upload'

mountApp({
  pages: {
    '/': { title: 'Knowledge', icon: 'layers', component: KnowledgePage },
    '/pages/:id': { title: 'Page', icon: 'document', component: PageView },
    '/upload': { title: 'Add knowledge', icon: 'upload', component: UploadPage },
    '/contributions': { title: 'Contributions', icon: 'list', component: ContributionsPage },
    '/jobs': { title: 'Status', icon: 'clock', component: JobsPage },
    '/about': { title: 'About', icon: 'text', component: AboutPage },
  },
})
