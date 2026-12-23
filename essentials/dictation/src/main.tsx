import { mountApp } from '@openbase/app-sdk/ui'
import { SnippetsPage } from './pages/snippets'
import { StartPage } from './pages/start'
import { StylePage } from './pages/style'
import { WordsPage } from './pages/words'
import { titles } from './strings'

mountApp({
  pages: {
    '/': { title: 'Start', titles: titles('start'), icon: 'mic', component: StartPage },
    '/words': { title: 'Words', titles: titles('words'), icon: 'type', component: WordsPage },
    '/snippets': { title: 'Snippets', titles: titles('snippets'), icon: 'quote', component: SnippetsPage },
    '/style': { title: 'Style', titles: titles('style'), icon: 'sparkles', component: StylePage },
  },
})
