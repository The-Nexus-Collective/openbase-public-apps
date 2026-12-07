import { useMemo, useState } from 'react'
import { Button, Dialog, Stack, Text, TextField, notify, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import { type ButtonSpec } from '../../openbase.app'
import { useCall } from '../call'
import type { TreeResult } from '../../server/index'
import type { ButtonMessage, ButtonPress, ButtonProps } from '../canvas/action-button'
import { localDay } from '../canvas/dates'
import { editorWordsFor } from '../canvas/words-editor'
import { useStrings } from '../i18n'
import { mailFailureText } from './automations'
import { ButtonExtras, extrasDraft, extrasSpec, type ExtrasDraft } from './button-steps'
import { treeTouches, useLiveRead } from '../live-touches'

type Done = { mailFailed: string | null }

export function useButtonBlock(page: string) {
  const { locale } = useShellContext()
  const words = editorWordsFor(locale)
  const t = useStrings()
  const navigate = useNavigate()
  const press = useCall<Done>('pressBlockButton')
  const fromTemplate = useCall<{ id: string }>('fromTemplate')
  const [asking, setAsking] = useState<{ press: ButtonPress; answers: Record<string, string> } | null>(null)
  const [setting, setSetting] = useState<{ block: string; draft: ExtrasDraft } | null>(null)
  const [opening, setOpening] = useState<string | null>(null)
  const [go, setGo] = useState<ButtonProps['buttonGo']>(null)
  const [set, setSet] = useState<ButtonProps['buttonSet']>(null)
  const tree = useLiveRead<TreeResult>('tree', setting ? {} : null, ['pages'], (data, c) => treeTouches(data.nodes)(c))
  const databases = (tree.data?.nodes ?? []).filter((n) => n.kind === 'database').map((n) => ({ value: n.id, label: n.title || t.untitled }))

  const run = async (p: ButtonPress, answers: Record<string, string> | null) => {
    try {
      if ((p.actions.steps ?? []).length) {
        const done = await press.run({
          page,
          block: p.block,
          label: p.label,
          steps: p.actions.steps,
          ...(p.actions.variables?.length ? { variables: p.actions.variables } : {}),
          ...(p.actions.confirm ? { confirm: p.actions.confirm, confirmed: true } : {}),
          ...(answers ? { answers } : {}),
          today: localDay(new Date()),
          press: crypto.randomUUID(),
        })
        if (done.mailFailed) void notify(mailFailureText(t, done.mailFailed) ?? t.mailFailed)
      }
      if (p.asked) {
        setGo({ block: p.block, at: Date.now() })
        if (p.url) setOpening(p.url)
      }
      if (p.template) navigate(`/pages/${(await fromTemplate.run({ template: p.template, parent: page, today: localDay(new Date()) })).id}`)
      else if (p.page) navigate(`/pages/${p.page}`)
    } catch (err) {
      void notify(err instanceof Error && err.message ? err.message : words.failed)
    }
  }

  const message = (m: { type: string }): boolean => {
    const own = m as ButtonMessage
    if (own.type === 'pressBlockButton') {
      if (own.press.asked) setAsking({ press: own.press, answers: {} })
      else void run(own.press, null)
      return true
    }
    if (own.type === 'buttonActions') {
      let parsed: ButtonSpec = {}
      try {
        parsed = own.actions ? (JSON.parse(own.actions) as ButtonSpec) : {}
      } catch {
        parsed = {}
      }
      setSetting({ block: own.block, draft: extrasDraft(parsed) })
      return true
    }
    return false
  }

  const saveSetting = () => {
    if (!setting) return
    const spec = extrasSpec({ ...setting.draft, variables: setting.draft.variables.filter((v) => v.kind !== 'property') })
    setSet({ block: setting.block, actions: Object.keys(spec).length ? JSON.stringify(spec) : '', at: Date.now() })
    setSetting(null)
  }

  const asks = (asking?.press.actions.variables ?? []).filter((v) => v.kind === 'ask')
  const dialog = (
    <>
      <Dialog
        open={asking !== null}
        title={asking?.press.label ?? ''}
        size="sm"
        onClose={() => setAsking(null)}
        actions={
          <>
            <Button variant="ghost" onPress={() => setAsking(null)}>
              {t.cancel}
            </Button>
            <Button
              variant="primary"
              onPress={() => {
                if (!asking) return
                void run(asking.press, asks.length ? asking.answers : null)
                setAsking(null)
              }}
            >
              {words.buttonRun}
            </Button>
          </>
        }
      >
        <Stack gap="sm">
          {asking?.press.actions.confirm ? <Text>{asking.press.actions.confirm}</Text> : null}
          {asking ? asks.map((v) => <TextField key={v.name} label={v.name} value={asking.answers[v.name] ?? ''} onChange={(answer) => setAsking({ ...asking, answers: { ...asking.answers, [v.name]: answer } })} />) : null}
        </Stack>
      </Dialog>
      <Dialog
        open={setting !== null}
        title={words.buttonActionsTitle}
        onClose={() => setSetting(null)}
        actions={
          <>
            <Button variant="ghost" onPress={() => setSetting(null)}>
              {t.cancel}
            </Button>
            <Button variant="primary" onPress={saveSetting}>
              {t.save}
            </Button>
          </>
        }
      >
        {setting ? <ButtonExtras value={setting.draft} onChange={(draft) => setSetting({ ...setting, draft })} databases={databases} properties={[]} /> : null}
      </Dialog>
      <Dialog
        open={opening !== null}
        title={words.buttonOpenLinkAsk}
        onClose={() => setOpening(null)}
        actions={
          <Button variant="primary" icon="external" href={opening ?? undefined} onPress={() => setOpening(null)}>
            {words.buttonOpenUrl}
          </Button>
        }
      >
        <Text truncate>{opening ?? ''}</Text>
      </Dialog>
    </>
  )
  const props = useMemo<ButtonProps>(() => ({ buttonGo: go, buttonSet: set }), [go, set])
  return { props, message, dialog }
}
