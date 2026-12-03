import { useEffect, useState } from 'react'
import { Button, Checkbox, Dialog, Progress, SegmentedControl, Select, Slider, Stack, Text } from '@openbase/app-sdk/ui'
import { DEFAULT_OPTIONS, PIN_LENGTH, RANDOM_LENGTH, SEPARATORS, WORD_COUNT, generate, quickPasswordRecipe, recipeOf, type GeneratorOptions } from './generator'
import { STRENGTH_TEXT, passwordStrength, pinStrength } from './strength'
import type { Key, T } from './i18n'

const SEPARATOR_TEXT: Record<(typeof SEPARATORS)[number], Key> = { '-': 'sepHyphens', ' ': 'sepSpaces', '.': 'sepPeriods', ',': 'sepCommas', _: 'sepUnderscores', '': 'sepNone' }
let remembered = DEFAULT_OPTIONS
export const quickPassword = () => generate(quickPasswordRecipe(remembered))

export function PasswordGenerator({ open, onUse, onClose, touch, t }: { open: boolean; onUse: (password: string) => void; onClose: () => void; touch: () => void; t: T }) {
  const [options, setOptions] = useState(remembered)
  const [password, setPassword] = useState('')
  const [round, setRound] = useState(0)
  useEffect(() => {
    if (!open) { setPassword(''); return }
    let current = true
    void generate(recipeOf(options)).then((value) => { if (current && value) setPassword(value) }, () => {})
    return () => { current = false }
  }, [open, options, round])
  const set = <K extends keyof GeneratorOptions>(key: K, value: GeneratorOptions[K]) => { touch(); setOptions((old) => (remembered = { ...old, [key]: value })) }
  const strength = options.kind === 'pin' ? pinStrength(password) : passwordStrength(password)
  const only = (on: boolean, ...others: boolean[]) => on && !others.some(Boolean)
  return <Dialog open={open} title={t('generator')} onClose={onClose} actions={<>
    <Button icon="refresh" onPress={() => { touch(); setRound(round + 1) }}>{t('generateAnother')}</Button>
    <Button icon="copy" copy={password} disabled={!password} onPress={touch}>{t('copy')}</Button>
    <Button variant="primary" disabled={!password} onPress={() => { touch(); onUse(password) }}>{t('usePassword')}</Button>
  </>}>
    <Stack gap="lg">
      <Stack gap="xs">
        <Text weight="semibold">{password || ' '}</Text>
        <Progress value={strength.score} max={3} tone={strength.tone} label={t('passwordStrength')} />
        <Text size="sm" tone={strength.tone}>{t(STRENGTH_TEXT[strength.label])}</Text>
      </Stack>
      <SegmentedControl label={t('generatorStyle')} value={options.kind} onChange={(kind) => set('kind', kind as GeneratorOptions['kind'])} options={[{ value: 'random', label: t('styleRandom') }, { value: 'memorable', label: t('styleMemorable') }, { value: 'pin', label: t('stylePin') }]} />
      {options.kind === 'random' && <Stack>
        <Slider label={t('charCount')} value={options.length} min={RANDOM_LENGTH[0]} max={RANDOM_LENGTH[1]} step={1} onChange={(n) => set('length', n)} />
        <Checkbox label={t('letters')} checked={options.letters} disabled={only(options.letters, options.digits, options.symbols)} onChange={(b) => set('letters', b)} />
        <Checkbox label={t('numbers')} checked={options.digits} disabled={only(options.digits, options.letters, options.symbols)} onChange={(b) => set('digits', b)} />
        <Checkbox label={t('symbols')} checked={options.symbols} disabled={only(options.symbols, options.letters, options.digits)} onChange={(b) => set('symbols', b)} />
        <Checkbox label={t('avoidAmbiguous')} checked={options.avoidAmbiguous} onChange={(b) => set('avoidAmbiguous', b)} />
      </Stack>}
      {options.kind === 'memorable' && <Stack>
        <Slider label={t('wordCount')} value={options.words} min={WORD_COUNT[0]} max={WORD_COUNT[1]} step={1} onChange={(n) => set('words', n)} />
        <Select label={t('separator')} value={options.separator || 'none'} onChange={(s) => set('separator', s === 'none' ? '' : s)} options={SEPARATORS.map((s) => ({ value: s || 'none', label: t(SEPARATOR_TEXT[s]) }))} />
        <Checkbox label={t('capitalize')} checked={options.capitalize} onChange={(b) => set('capitalize', b)} />
        <Checkbox label={t('addNumber')} checked={options.digit} onChange={(b) => set('digit', b)} />
        <Text size="sm" tone="muted">{t('wordlistCredit')}</Text>
      </Stack>}
      {options.kind === 'pin' && <Slider label={t('pinDigits')} value={options.pinLength} min={PIN_LENGTH[0]} max={PIN_LENGTH[1]} step={1} onChange={(n) => set('pinLength', n)} />}
    </Stack>
  </Dialog>
}
