import { expect, it } from 'vitest'
import { cr, dr, entry, report, setup } from './support'

const split = (n: number) => [...Array.from({ length: n - 1 }, () => dr('expense', '1')), cr('bank', String(n - 1))]

it('[S5] twenty lines commit in one transaction', async () => {
  const { scope, p } = await setup('Twenty')
  await entry(scope, '20', split(20))
  const result = await report(scope)
  expect(result.period.version).toBe(p.version + 1)
  expect(result.trial.find((r) => r.account === 'expense')?.debit).toBe('19.00')
  expect(result.trial.find((r) => r.account === 'bank')?.credit).toBe('19.00')
})
it('[S6] a 21-line posting fails intact', async () => {
  const { scope } = await setup('Oversized')
  const before = await report(scope)
  await expect(entry(scope, '21', split(21))).rejects.toMatchObject({ code: 'invalid' })
  expect(await report(scope)).toEqual(before)
})
it('[S7] one grosz and an invalid last account each prevent the whole posting', async () => {
  const { scope } = await setup('Imbalance')
  const before = await report(scope)
  await expect(entry(scope, 'diff', [dr('expense', '1'), cr('bank', '1.01')])).rejects.toMatchObject({
    code: 'invalid',
  })
  await expect(entry(scope, 'bad', [dr('expense', '1'), cr('otherCompany', '1')])).rejects.toMatchObject({
    code: 'invalid',
  })
  expect(await report(scope)).toEqual(before)
})
