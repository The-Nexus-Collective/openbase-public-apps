import type { Question } from '../shared/doc'

export function conditionalQuestions(): Question[] {
  const yesNo = { type: 'select' as const, options: ['Ja', 'Nein'], required: true }
  const yes = (question: string) => [{ question, equals: 'Ja' }]
  return [
    { ...yesNo, id: 'plus1', label: 'Bringst du eine Begleitung mit?' },
    { id: 'guest_name', label: 'Name der Begleitung', type: 'text', required: true, showIf: yes('plus1') },
    { ...yesNo, id: 'hotel', label: 'Brauchst du ein Hotelzimmer?' },
    {
      id: 'hotel_zimmer', type: 'select', label: 'Hotelzimmer für wie viele Personen?', required: true,
      options: ['1 Person', '2 Personen'], showIf: yes('hotel'),
      optionRules: [{ option: '2 Personen', showIf: yes('plus1') }],
    },
    { ...yesNo, id: 'anreise', label: 'Sollen wir deine Anreise organisieren?' },
    { id: 'origin', label: 'Von wo?', type: 'text', required: true, showIf: yes('anreise') },
    { id: 'transport', label: 'Flugzeug oder Zug?', type: 'select', options: ['Flugzeug', 'Zug'], required: true, showIf: yes('anreise') },
  ]
}
