import { describe, expect, it } from 'vitest'
import { copyAddress, copyIssueOf, copyLanguage, copyMail } from '../server/form-copy'
import type { FormQuestion } from '../openbase.app'

const email: FormQuestion = { property: 'e', name: 'Email', type: 'email', required: false, description: '' }
const other: FormQuestion = { property: 'o', name: 'Backup', type: 'email', required: false, description: '' }
const text: FormQuestion = { property: 't', name: 'Note', type: 'text', required: false, description: '' }

describe('the copy of a form answer', () => {
  it('[S852] goes to the first answered email question, in the language of the person answering', () => {
    expect(copyAddress([text, email, other], { t: 'a@example.com', e: 'not an address', o: ' Ada@Example.com ' })).toBe('ada@example.com')
    expect(copyAddress([text], { t: 'a@example.com' })).toBeNull()
    expect([copyLanguage('de-DE'), copyLanguage('nn'), copyLanguage('pl'), copyLanguage('fr'), copyLanguage(undefined)]).toEqual(['de', 'nb', 'pl', 'en', 'en'])
    expect(copyMail('de', 'Anmeldung', [['Titel', 'Ada'], ['Email', 'ada@example.com']])).toEqual({
      subject: 'Ihre Antworten auf Anmeldung',
      text: 'Danke. Diese Antworten haben Sie mit Anmeldung gesendet:\n\nTitel: Ada\nEmail: ada@example.com',
    })
  })

  it('[S853] turns copies off only when mail is off or no shared mailbox may send, not at the daily limit', () => {
    expect([copyIssueOf('mail_off'), copyIssueOf('mail_no_sender'), copyIssueOf('mail_limit'), copyIssueOf('mail_failed'), copyIssueOf(null)]).toEqual(['mail_off', 'mail_no_sender', null, null, null])
  })
})
