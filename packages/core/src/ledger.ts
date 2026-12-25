import { Asset, contract, Keypair, Networks } from '@stellar/stellar-sdk'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import type { GuardianKeys } from './oprf.ts'

export interface NetworkConfig {
  rpcUrl: string
  networkPassphrase: string
}

export const TESTNET = {
  rpcUrl: 'https://soroban-testnet.stellar.org',
  networkPassphrase: Networks.TESTNET,
  friendbotUrl: 'https://friendbot.stellar.org',
} as const

/** Contract errors, in the order of `Error` in `types.rs`. */
const ERRORS: Record<number, string> = {
  1: 'This response does not exist',
  2: 'This organisation is not a partner of the response',
  3: 'The response is closed',
  4: 'This organisation is suspended',
  5: 'The amount must be greater than zero',
  6: "The organisation's budget is too low",
  7: 'Invalid guardian set',
  8: 'Names need 1 to 64 bytes',
  9: 'Too many partners at once',
}

export interface Receipt {
  period: bigint
  paid: bigint
  withheld: bigint
  total: bigint
}

export interface Partner {
  name: string
  operator: string
  active: boolean
  budget: bigint
  paid: bigint
  withheld: bigint
}

export interface ResponseInfo {
  coordinator: string
  name: string
  token: string
  cap: bigint
  period_secs: bigint
  opened_at: bigint
  closed: boolean
  guardians: { threshold: number; group_key: Uint8Array; share_keys: Uint8Array[] }
}

interface Result<T> {
  isOk(): boolean
  unwrap(): T
  unwrapErr(): { message: string }
}
type Call<A, T> = (args: A) => Promise<contract.AssembledTransaction<Result<T>>>

interface OnceMethods {
  open_response: Call<
    {
      coordinator: string
      name: string
      token: string
      cap: bigint
      period_secs: bigint
      guardians: ResponseInfo['guardians']
      partners: { org: string; name: string }[]
    },
    number
  >
  add_partner: Call<{ response: number; partner: { org: string; name: string } }, void>
  suspend_partner: Call<{ response: number; org: string }, void>
  set_operator: Call<{ response: number; org: string; operator: string }, void>
  close_response: Call<{ response: number }, void>
  fund: Call<{ response: number; org: string; funder: string; amount: bigint }, bigint>
  withdraw: Call<{ response: number; org: string; amount: bigint }, bigint>
  assist: Call<{ response: number; org: string; tag: Uint8Array; payee: string; amount: bigint }, Receipt>
  received: Call<{ response: number; tag: Uint8Array }, bigint>
  response: Call<{ response: number }, ResponseInfo>
  partner: Call<{ response: number; org: string }, Partner>
}

export interface Sent<T> {
  result: T
  hash: string
}

/** Typed access to one deployed Once contract. Pass a keypair to write. */
export class OnceLedger {
  readonly contractId: string
  readonly #client: contract.Client & OnceMethods

  private constructor(contractId: string, client: contract.Client & OnceMethods) {
    this.contractId = contractId
    this.#client = client
  }

  static async connect(contractId: string, network: NetworkConfig, signer?: Keypair): Promise<OnceLedger> {
    const { rpcUrl, networkPassphrase } = network
    const client = await contract.Client.from<OnceMethods>({
      contractId,
      rpcUrl,
      networkPassphrase,
      ...(signer && {
        publicKey: signer.publicKey(),
        ...contract.basicNodeSigner(signer, networkPassphrase),
      }),
    })
    return new OnceLedger(contractId, client as contract.Client & OnceMethods)
  }

  openResponse(p: {
    coordinator: string
    name: string
    token: string
    cap: bigint
    periodSecs: bigint
    keys: GuardianKeys
    partners: { org: string; name: string }[]
  }): Promise<Sent<number>> {
    const { periodSecs, keys, ...rest } = p
    return this.#send(
      this.#client.open_response({
        ...rest,
        period_secs: periodSecs,
        guardians: {
          threshold: keys.threshold,
          group_key: hexToBytes(keys.groupKey),
          share_keys: keys.shareKeys.map((k) => hexToBytes(k)),
        },
      }),
    )
  }

  fund(response: number, org: string, funder: string, amount: bigint) {
    return this.#send(this.#client.fund({ response, org, funder, amount }))
  }

  setOperator(response: number, org: string, operator: string) {
    return this.#send(this.#client.set_operator({ response, org, operator }))
  }

  withdraw(response: number, org: string, amount: bigint) {
    return this.#send(this.#client.withdraw({ response, org, amount }))
  }

  assist(p: { response: number; org: string; tag: string; payee: string; amount: bigint }) {
    return this.#send(this.#client.assist({ ...p, tag: hexToBytes(p.tag) }))
  }

  received(response: number, tag: string): Promise<bigint> {
    return this.#read(this.#client.received({ response, tag: hexToBytes(tag) }))
  }

  response(response: number): Promise<ResponseInfo> {
    return this.#read(this.#client.response({ response }))
  }

  partner(response: number, org: string): Promise<Partner> {
    return this.#read(this.#client.partner({ response, org }))
  }

  /** The guardian keys a device must verify answers against. */
  async guardianKeys(response: number): Promise<GuardianKeys> {
    const { guardians: g } = await this.response(response)
    return { threshold: g.threshold, groupKey: bytesToHex(g.group_key), shareKeys: g.share_keys.map((k) => bytesToHex(k)) }
  }

  /** For guardians: who may ask on behalf of `org`. */
  async operatorOf(response: number, org: string): Promise<string | null> {
    const [r, p] = await Promise.all([
      this.#client.response({ response }),
      this.#client.partner({ response, org }),
    ])
    if (!r.result.isOk() || !p.result.isOk()) return null
    const partner = p.result.unwrap()
    return partner.active && !r.result.unwrap().closed ? partner.operator : null
  }

  async #read<T>(call: Promise<contract.AssembledTransaction<Result<T>>>): Promise<T> {
    return unwrap((await call).result)
  }

  async #send<T>(call: Promise<contract.AssembledTransaction<Result<T>>>): Promise<Sent<T>> {
    const tx = await call
    unwrap(tx.result) // Simulation already knows about contract errors; do not pay to learn them.
    const sent = await tx.signAndSend()
    return { result: unwrap(sent.result), hash: sent.sendTransactionResponse?.hash ?? '' }
  }
}

function unwrap<T>(r: Result<T>): T {
  if (r.isOk()) return r.unwrap()
  throw new Error(describeError(r.unwrapErr().message))
}

/** Maps `Error(Contract, #6)` style text to something a field worker can act on. */
export function describeError(message: string): string {
  const code = /Contract, #(\d+)/.exec(message)?.[1]
  return (code && ERRORS[Number(code)]) || message
}

export const nativeToken = (networkPassphrase: string) => Asset.native().contractId(networkPassphrase)

/** Creates and funds a throwaway testnet account. */
export async function fundedTestnetAccount(): Promise<Keypair> {
  const kp = Keypair.random()
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${TESTNET.friendbotUrl}?addr=${kp.publicKey()}`).catch(() => null)
    if (res?.ok) return kp
    if (attempt === 4) throw new Error('The testnet faucet is not answering. Try again in a minute.')
    await new Promise((r) => setTimeout(r, 1_000 * attempt))
  }
}

export const STROOPS = 10_000_000n
export const toUnits = (stroops: bigint) => Number(stroops) / Number(STROOPS)
