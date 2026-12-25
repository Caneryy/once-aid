/** A government or agency ID. Kept on the device; never sent anywhere. */
export interface Identity {
  /** ISO country code or issuing agency, e.g. `TR`, `UNHCR`. */
  issuer: string
  /** Document type, e.g. `NATIONAL_ID`. */
  type: string
  number: string
}

const clean = (s: string) => s.normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{N}]/gu, '')

/**
 * One spelling per document, so "123-456 78" and "12345678" give the same tag.
 * Two *different* documents of one person still look like two people.
 */
export function canonicalId(id: Identity): string {
  const parts = [id.issuer, id.type, id.number].map(clean)
  if (parts.some((p) => p.length === 0)) throw new Error('Issuer, type and number are all required')
  return parts.join(':')
}

/** Checksum of the 11-digit Turkish national ID; catches typing mistakes. */
export function isValidTurkishId(number: string): boolean {
  if (!/^[1-9]\d{10}$/.test(number)) return false
  const d = [...number].map(Number) as number[]
  const at = (i: number) => d[i]!
  const odd = at(0) + at(2) + at(4) + at(6) + at(8)
  const even = at(1) + at(3) + at(5) + at(7)
  const tenth = (((odd * 7 - even) % 10) + 10) % 10
  const eleventh = (odd + even + at(9)) % 10
  return at(9) === tenth && at(10) === eleventh
}
