/**
 * Threshold oblivious PRF over BLS12-381.
 *
 *   device     M = HashToG1(context, id)      B = r·M          (r random)
 *   guardian i E_i = k_i·B                                      (sees only B)
 *   device     check e(E_i, G2) = e(B, K_i)
 *              S = r⁻¹ · Σ λ_i·E_i = k·M       tag = SHA-256(S)
 *
 * B is a uniformly random point, so a guardian learns nothing about the ID.
 * k exists nowhere, so testing a guessed ID always takes `threshold` guardians.
 * That matters because national IDs have so few possible values that a plain
 * hash of one can be reversed by trying them all.
 */
import { bls12_381 } from '@noble/curves/bls12-381.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, concatBytes, hexToBytes, randomBytes, utf8ToBytes } from '@noble/hashes/utils.js'

const G1 = bls12_381.G1.Point
const G2 = bls12_381.G2.Point
const Fr = bls12_381.fields.Fr
type G1Point = InstanceType<typeof G1>

const ID_DST = 'ONCE-V1-ID_BLS12381G1_XMD:SHA-256_SSWU_RO_'
const TAG_DOMAIN = utf8ToBytes('ONCE-V1-TAG')

export interface GuardianKeys {
  threshold: number
  /** Compressed G2, hex. */
  groupKey: string
  /** Index 0 belongs to guardian 1. */
  shareKeys: string[]
}

export interface GuardianShare {
  /** 1-based. */
  index: number
  /** 32-byte scalar, hex. Secret. */
  secret: string
}

export interface Evaluation {
  index: number
  /** Compressed G1, hex. */
  point: string
}

export interface Blinding {
  r: bigint
  /** Compressed G1, hex. The only thing guardians receive. */
  blinded: string
}

const randomScalar = (): bigint => {
  // 48 bytes reduced mod r keeps the bias negligible; zero is not invertible.
  for (;;) {
    const x = Fr.create(BigInt('0x' + bytesToHex(randomBytes(48))))
    if (x !== 0n) return x
  }
}

/** Parses untrusted input: must be on the curve, in the subgroup and not zero. */
function parseG1(hex: string): G1Point {
  const p = G1.fromHex(hex)
  p.assertValidity()
  if (p.is0()) throw new Error('Point at infinity')
  return p
}

/** Binds tags to one response of one contract, so they cannot be linked across responses. */
export const tagContext = (contractId: string, response: number) => `${contractId}/${response}`

export function blind(context: string, canonicalId: string): Blinding {
  const m = bls12_381.G1.hashToCurve(utf8ToBytes(`${context}|${canonicalId}`), { DST: ID_DST })
  const r = randomScalar()
  return { r, blinded: G1.fromAffine(m.toAffine()).multiply(r).toHex(true) }
}

export function evaluate(share: GuardianShare, blinded: string): Evaluation {
  const k = Fr.fromBytes(hexToBytes(share.secret))
  return { index: share.index, point: parseG1(blinded).multiply(k).toHex(true) }
}

/** True if `ev` was computed with the share behind that guardian's public key. */
export function verifyEvaluation(keys: GuardianKeys, blinded: string, ev: Evaluation): boolean {
  const shareKey = keys.shareKeys[ev.index - 1]
  if (!shareKey) return false
  try {
    const { Fp12 } = bls12_381.fields
    const left = bls12_381.pairing(parseG1(ev.point), G2.BASE)
    const right = bls12_381.pairing(parseG1(blinded), G2.fromHex(shareKey))
    return Fp12.eql(left, right)
  } catch {
    return false
  }
}

function lagrangeAtZero(i: number, indices: number[]): bigint {
  let num = 1n
  let den = 1n
  for (const j of indices) {
    if (j === i) continue
    num = Fr.mul(num, BigInt(j))
    den = Fr.mul(den, Fr.sub(BigInt(j), BigInt(i)))
  }
  return Fr.div(num, den)
}

/** Combines verified evaluations into the 32-byte tag, hex. */
export function finalize(keys: GuardianKeys, blinding: Blinding, evaluations: Evaluation[]): string {
  const distinct = new Map<number, Evaluation>()
  for (const ev of evaluations) {
    if (verifyEvaluation(keys, blinding.blinded, ev)) distinct.set(ev.index, ev)
  }
  const used = [...distinct.values()].slice(0, keys.threshold)
  if (used.length < keys.threshold) {
    throw new Error(`Need ${keys.threshold} valid guardian answers, got ${used.length}`)
  }
  const indices = used.map((e) => e.index)
  const combined = used.reduce(
    (sum, e) => sum.add(parseG1(e.point).multiply(lagrangeAtZero(e.index, indices))),
    G1.ZERO,
  )
  const s = combined.multiply(Fr.inv(blinding.r))
  return bytesToHex(sha256(concatBytes(TAG_DOMAIN, s.toBytes(true))))
}

/**
 * Creates a guardian key set with a single dealer. The dealer briefly knows the
 * whole key; a real deployment needs a distributed key generation instead.
 */
export function dealKeys(threshold: number, count: number): { keys: GuardianKeys; shares: GuardianShare[] } {
  if (threshold < 2 || threshold > count) throw new Error('Threshold must be between 2 and the guardian count')
  const coefficients = Array.from({ length: threshold }, randomScalar)
  const shares: GuardianShare[] = []
  const shareKeys: string[] = []
  for (let index = 1; index <= count; index++) {
    const y = coefficients.reduceRight((acc, c) => Fr.add(Fr.mul(acc, BigInt(index)), c), 0n)
    shares.push({ index, secret: bytesToHex(Fr.toBytes(y)) })
    shareKeys.push(G2.BASE.multiply(y).toHex(true))
  }
  return { keys: { threshold, groupKey: G2.BASE.multiply(coefficients[0]!).toHex(true), shareKeys }, shares }
}

export function publicKeyOf(share: GuardianShare): string {
  return G2.BASE.multiply(Fr.fromBytes(hexToBytes(share.secret))).toHex(true)
}

/** Checks that the share keys really interpolate to the published group key. */
export function keysAreConsistent(keys: GuardianKeys): boolean {
  const combine = (indices: number[]) =>
    indices
      .reduce((sum, i) => sum.add(G2.fromHex(keys.shareKeys[i - 1]!).multiply(lagrangeAtZero(i, indices))), G2.ZERO)
      .toHex(true)
  try {
    const head = Array.from({ length: keys.threshold - 1 }, (_, i) => i + 1)
    // Swapping in each remaining key covers every share, not just the first few.
    for (let i = keys.threshold; i <= keys.shareKeys.length; i++) {
      if (combine([...head, i]) !== keys.groupKey) return false
    }
    return keys.shareKeys.length >= keys.threshold
  } catch {
    return false
  }
}
