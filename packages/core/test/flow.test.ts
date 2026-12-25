import { Keypair } from '@stellar/stellar-sdk'
import { describe, expect, it } from 'vitest'
import { canonicalId, isValidTurkishId } from '../src/identity.ts'
import { Guardian, signRequest, type GuardianOptions } from '../src/guardian.ts'
import { describeError } from '../src/ledger.ts'
import { blind, dealKeys } from '../src/oprf.ts'
import { deriveTag, type AskGuardian } from '../src/tagging.ts'

const contractId = 'CTEST'
const org = 'GORG'
const operator = Keypair.random()
const { keys, shares } = dealKeys(2, 3)
const make = (i: number, extra: Partial<GuardianOptions> = {}) =>
  new Guardian({
    share: shares[i]!,
    contractId,
    operatorOf: async (r, o) => (r === 1 && o === org ? operator.publicKey() : null),
    ...extra,
  })
const ask = (g: Guardian): AskGuardian => (r) => g.evaluate(r)
const base = { contractId, response: 1, org, operator, keys }
const id = { issuer: 'TR', type: 'NATIONAL_ID', number: '10000000146' }
const down: AskGuardian = () => Promise.reject(new Error('offline'))

describe('identity', () => {
  it('ignores spacing, punctuation and case', () => {
    expect(canonicalId({ issuer: 'tr', type: 'national id', number: ' ab-12 3' })).toBe('TR:NATIONALID:AB123')
  })
  it('does not confuse field boundaries and rejects empty fields', () => {
    expect(canonicalId({ issuer: 'A', type: 'B', number: 'C1' })).not.toBe(canonicalId({ issuer: 'A', type: 'BC', number: '1' }))
    expect(() => canonicalId({ ...id, number: ' - ' })).toThrow()
  })
  it('validates the Turkish checksum', () => {
    expect(isValidTurkishId('10000000146')).toBe(true)
    expect(isValidTurkishId('10000000147')).toBe(false)
    expect(isValidTurkishId('00000000000')).toBe(false)
  })
})

describe('deriving a tag', () => {
  it('matches across organisations and survives one guardian being down or lying', async () => {
    const all = [0, 1, 2].map((i) => ask(make(i)))
    const { tag, answered } = await deriveTag({ ...base, guardians: all }, id)
    expect(answered).toHaveLength(2)
    expect((await deriveTag({ ...base, guardians: [down, all[1]!, all[2]!] }, id)).tag).toBe(tag)
    const liar = ask(make(0, { share: { ...dealKeys(2, 3).shares[0]!, index: 1 } }))
    const r = await deriveTag({ ...base, guardians: [liar, all[1]!, all[2]!] }, id)
    expect(r).toMatchObject({ tag, answered: [2, 3] })
  })
  it('fails closed when too few guardians answer', async () => {
    await expect(deriveTag({ ...base, guardians: [down, down, ask(make(2))] }, id)).rejects.toThrow('Only 1 of 2')
  })
})

describe('guardian', () => {
  const blinded = blind('c', 'x').blinded
  const fields = { contractId, response: 1, org, blinded }

  it('rejects strangers, stale requests and tampering', async () => {
    const g = make(0)
    const good = signRequest(operator, fields)
    await expect(g.evaluate(signRequest(Keypair.random(), fields))).rejects.toMatchObject({ status: 401 })
    await expect(g.evaluate(signRequest(operator, fields, Date.now() - 120_000))).rejects.toMatchObject({ status: 401 })
    await expect(g.evaluate({ ...good, timestamp: NaN })).rejects.toMatchObject({ status: 401 })
    await expect(g.evaluate({ ...good, blinded: blind('c', 'y').blinded })).rejects.toMatchObject({ status: 401 })
    await expect(g.evaluate(signRequest(operator, { ...fields, org: 'GX' }))).rejects.toMatchObject({ status: 403 })
    await expect(g.evaluate(signRequest(operator, { ...fields, contractId: 'C2' }))).rejects.toMatchObject({ status: 403 })
    await expect(g.evaluate(good)).resolves.toMatchObject({ index: 1 })
  })

  it('caps daily evaluations and resets the next day', async () => {
    let now = Date.now()
    const g = make(0, { dailyQuota: 2, now: () => now })
    const call = () => g.evaluate(signRequest(operator, fields, now))
    await call()
    await call()
    await expect(call()).rejects.toMatchObject({ status: 429 })
    now += 86_400_000
    await expect(call()).resolves.toBeDefined()
  })
})

it('explains contract errors', () => {
  expect(describeError('HostError: Error(Contract, #6)')).toContain('budget')
  expect(describeError('boom')).toBe('boom')
})
