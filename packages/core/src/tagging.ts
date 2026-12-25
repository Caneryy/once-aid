import type { Keypair } from '@stellar/stellar-sdk'
import { signRequest, type EvaluationRequest } from './guardian.ts'
import { canonicalId, type Identity } from './identity.ts'
import { blind, finalize, tagContext, verifyEvaluation, type Evaluation, type GuardianKeys } from './oprf.ts'

export type AskGuardian = (req: EvaluationRequest) => Promise<Evaluation>

export interface TagResult {
  /** 32 bytes, hex. */
  tag: string
  /** Exactly what left the device. */
  blinded: string
  /** Guardians whose answers were verified. */
  answered: number[]
}

export interface TagParams {
  contractId: string
  response: number
  org: string
  operator: Keypair
  /** Read from the contract, not from the guardians. */
  keys: GuardianKeys
  guardians: AskGuardian[]
}

/**
 * Turns an ID into its tag. Slow, offline or lying guardians are tolerated as
 * long as `threshold` honest ones answer.
 */
export async function deriveTag(p: TagParams, id: Identity): Promise<TagResult> {
  const blinding = blind(tagContext(p.contractId, p.response), canonicalId(id))
  const { contractId, response, org } = p
  const request = signRequest(p.operator, { contractId, response, org, blinded: blinding.blinded })

  const valid = await firstValid(
    p.guardians.map((ask) => ask(request)),
    (ev) => verifyEvaluation(p.keys, blinding.blinded, ev),
    p.keys.threshold,
  )
  return {
    tag: finalize(p.keys, blinding, valid),
    blinded: blinding.blinded,
    answered: valid.map((e) => e.index).sort((a, b) => a - b),
  }
}

/** Resolves as soon as `needed` guardians with distinct indices gave a valid answer. */
function firstValid(
  answers: Promise<Evaluation>[],
  isValid: (ev: Evaluation) => boolean,
  needed: number,
): Promise<Evaluation[]> {
  return new Promise((resolve, reject) => {
    const valid = new Map<number, Evaluation>()
    const problems: string[] = []
    let open = answers.length
    const settle = () => {
      open--
      if (valid.size >= needed) resolve([...valid.values()])
      else if (open === 0) {
        reject(new Error(`Only ${valid.size} of ${needed} guardians answered correctly. ${problems.join('; ')}`))
      }
    }
    if (open === 0) reject(new Error('No guardians configured'))
    for (const answer of answers) {
      answer
        .then((ev) => {
          if (valid.size >= needed) return
          if (isValid(ev)) valid.set(ev.index, ev)
          else problems.push(`guardian ${ev.index} sent an invalid answer`)
        })
        .catch((e: unknown) => problems.push(e instanceof Error ? e.message : String(e)))
        .finally(settle)
    }
  })
}

/** Talks to a guardian over HTTP. */
export function httpGuardian(baseUrl: string, timeoutMs = 8_000): AskGuardian {
  return async (req) => {
    const res = await fetch(new URL('/evaluate', baseUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(req),
      signal: AbortSignal.timeout(timeoutMs),
    })
    const body = (await res.json()) as Evaluation & { error?: string }
    if (!res.ok) throw new Error(`${baseUrl}: ${body.error ?? res.status}`)
    return body
  }
}
