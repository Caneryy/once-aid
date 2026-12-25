import { describe, expect, it } from 'vitest'
import { bls12_381 } from '@noble/curves/bls12-381.js'
import { blind, dealKeys, evaluate, finalize, keysAreConsistent, publicKeyOf, verifyEvaluation } from '../src/oprf.ts'

const { keys, shares } = dealKeys(2, 3)
const [s1, s2, s3] = shares as [(typeof shares)[0], (typeof shares)[0], (typeof shares)[0]]

function tag(ctx: string, id: string, by = [s1, s2]) {
  const b = blind(ctx, id)
  return finalize(keys, b, by.map((s) => evaluate(s, b.blinded)))
}

describe('threshold OPRF', () => {
  it('gives the same tag whichever guardians answer, despite fresh blinding', () => {
    const t = tag('c/1', 'TR:ID:1')
    expect(t).toMatch(/^[0-9a-f]{64}$/)
    expect(tag('c/1', 'TR:ID:1', [s1, s3])).toBe(t)
    expect(tag('c/1', 'TR:ID:1', [s3, s2])).toBe(t)
  })

  it('separates people and responses', () => {
    const t = tag('c/1', 'TR:ID:1')
    expect(tag('c/1', 'TR:ID:2')).not.toBe(t)
    expect(tag('c/2', 'TR:ID:1')).not.toBe(t)
  })

  it('shows guardians a different point every time', () => {
    expect(blind('c/1', 'TR:ID:1').blinded).not.toBe(blind('c/1', 'TR:ID:1').blinded)
  })

  it('refuses fewer guardians than the threshold, including one counted twice', () => {
    const b = blind('c/1', 'x')
    const ev = evaluate(s1, b.blinded)
    expect(() => finalize(keys, b, [ev])).toThrow('Need 2')
    expect(() => finalize(keys, b, [ev, ev])).toThrow('Need 2')
  })

  it('detects a guardian using the wrong key or claiming another index', () => {
    const b = blind('c/1', 'x')
    const rogue = evaluate(dealKeys(2, 3).shares[0]!, b.blinded)
    expect(verifyEvaluation(keys, b.blinded, rogue)).toBe(false)
    expect(verifyEvaluation(keys, b.blinded, { ...evaluate(s1, b.blinded), index: 2 })).toBe(false)
    expect(finalize(keys, b, [rogue, evaluate(s2, b.blinded), evaluate(s3, b.blinded)])).toBe(tag('c/1', 'x'))
  })

  it('refuses points that would leak key material or are malformed', () => {
    const infinity = bls12_381.G1.Point.ZERO.toHex(true)
    // x = 4 is on the curve but outside the prime-order subgroup (0x80 marks compression).
    const outside = '80' + '4'.padStart(94, '0')
    const { Fp } = bls12_381.fields
    const y = Fp.sqrt(Fp.add(Fp.pow(4n, 3n), 4n))
    expect(bls12_381.G1.Point.fromAffine({ x: 4n, y }).isTorsionFree()).toBe(false)
    for (const bad of [infinity, outside, '00', 'zz'.repeat(48)]) expect(() => evaluate(s1, bad)).toThrow()
  })

  it('checks a published key set', () => {
    expect(shares.map(publicKeyOf)).toEqual(keys.shareKeys)
    expect(keysAreConsistent(keys)).toBe(true)
    const other = dealKeys(2, 3).keys
    expect(keysAreConsistent({ ...keys, groupKey: other.groupKey })).toBe(false)
    expect(keysAreConsistent({ ...keys, shareKeys: [...keys.shareKeys.slice(0, 2), other.shareKeys[2]!] })).toBe(false)
  })
})
