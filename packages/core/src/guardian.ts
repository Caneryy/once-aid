import { Keypair } from '@stellar/stellar-sdk'
import { utf8ToBytes } from '@noble/hashes/utils.js'
import { evaluate, type Evaluation, type GuardianShare } from './oprf.ts'

/** What a device sends to a guardian. Note what is missing: the ID. */
export interface EvaluationRequest {
  contractId: string
  response: number
  org: string
  blinded: string
  /** Unix milliseconds. */
  timestamp: number
  /** Operator's ed25519 signature over `requestMessage`, base64. */
  signature: string
}

export class GuardianError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const MAX_CLOCK_SKEW_MS = 60_000
const DAY_MS = 86_400_000

const requestMessage = (r: Omit<EvaluationRequest, 'signature'>) =>
  utf8ToBytes(['once-guardian-v1', r.contractId, r.response, r.org, r.blinded, r.timestamp].join('|'))

export function signRequest(
  operator: Keypair,
  fields: Omit<EvaluationRequest, 'signature' | 'timestamp'>,
  timestamp = Date.now(),
): EvaluationRequest {
  const unsigned = { ...fields, timestamp }
  return { ...unsigned, signature: toBase64(operator.sign(requestMessage(unsigned))) }
}

const toBase64 = (b: Uint8Array) => btoa(String.fromCharCode(...b))
const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

export interface GuardianOptions {
  share: GuardianShare
  contractId: string
  /** Reads the ledger: the operator of an active partner, or null. */
  operatorOf: (response: number, org: string) => Promise<string | null>
  /** Evaluations per organisation and day: the ceiling on testing guessed IDs. */
  dailyQuota?: number
  now?: () => number
}

/** Transport-independent guardian: the HTTP server and the browser sandbox share it. */
export class Guardian {
  readonly #o: Required<GuardianOptions>
  readonly #used = new Map<string, number>()
  #day = 0

  constructor(options: GuardianOptions) {
    this.#o = { dailyQuota: 5_000, now: Date.now, ...options }
  }

  get index(): number {
    return this.#o.share.index
  }

  async evaluate(req: EvaluationRequest): Promise<Evaluation> {
    if (req.contractId !== this.#o.contractId) throw new GuardianError(403, 'Unknown contract')
    if (!(Math.abs(this.#o.now() - req.timestamp) <= MAX_CLOCK_SKEW_MS)) {
      throw new GuardianError(401, 'Request expired')
    }
    const operator = await this.#o.operatorOf(req.response, req.org)
    if (!operator) throw new GuardianError(403, 'Not an active partner')
    if (!verifySignature(operator, req)) throw new GuardianError(401, 'Bad signature')
    this.#spendQuota(`${req.response}/${req.org}`)
    try {
      return evaluate(this.#o.share, req.blinded)
    } catch {
      throw new GuardianError(400, 'Invalid point')
    }
  }

  #spendQuota(key: string) {
    const day = Math.floor(this.#o.now() / DAY_MS)
    if (day !== this.#day) {
      this.#day = day
      this.#used.clear()
    }
    const used = this.#used.get(key) ?? 0
    if (used >= this.#o.dailyQuota) throw new GuardianError(429, 'Daily quota reached')
    this.#used.set(key, used + 1)
  }
}

function verifySignature(operator: string, req: EvaluationRequest): boolean {
  try {
    return Keypair.fromPublicKey(operator).verify(requestMessage(req), fromBase64(req.signature))
  } catch {
    return false
  }
}
