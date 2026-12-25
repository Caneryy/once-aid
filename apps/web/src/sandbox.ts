import type { Keypair } from '@stellar/stellar-sdk'
import {
  dealKeys,
  deriveTag,
  fundedTestnetAccount,
  Guardian,
  nativeToken,
  OnceLedger,
  STROOPS,
  TESTNET,
  toUnits,
  type AskGuardian,
  type GuardianKeys,
} from '@once/core'
import deployment from '../../../deployments/testnet.json'

export const CONTRACT_ID = deployment.contractId
export const CAP = 100
const BUDGET = 1_000

export type OrgId = 'north' | 'harbour'
export const ORGS: Record<OrgId, { name: string; place: string }> = {
  north: { name: 'North Relief', place: 'Registration tent, stadium' },
  harbour: { name: 'Harbour Aid', place: 'Help desk, ferry terminal' },
}

/** Invented people with IDs that no authority issues. */
export const PEOPLE = [
  { name: 'Amina', number: 'TEST-4821-07' },
  { name: 'Yusuf', number: 'TEST-1159-33' },
  { name: 'Elena', number: 'TEST-7730-52' },
] as const

export interface AssistOutcome {
  org: OrgId
  number: string
  tag: string
  blinded: string
  answered: number[]
  paid: number
  withheld: number
  total: number
  hash: string
}

export interface Sandbox {
  response: number
  assist: (org: OrgId, number: string, amount: number, onStep: (step: string) => void) => Promise<AssistOutcome>
}

interface Desk {
  keypair: Keypair
  ledger: OnceLedger
}

/**
 * Opens a fresh response on testnet with accounts that exist only in this tab.
 * The three guardians run in this page too; they use the same `Guardian` class
 * as the standalone server.
 */
export async function createSandbox(onStep: (step: string) => void): Promise<Sandbox> {
  onStep('Creating testnet accounts')
  const [coordinator, north, harbour, ...wallets] = (await Promise.all(
    Array.from({ length: 3 + PEOPLE.length }, fundedTestnetAccount),
  )) as [Keypair, Keypair, Keypair, ...Keypair[]]
  const connect = async (keypair: Keypair): Promise<Desk> => ({
    keypair,
    ledger: await OnceLedger.connect(CONTRACT_ID, TESTNET, keypair),
  })
  const [lead, northDesk, harbourDesk] = await Promise.all([connect(coordinator), connect(north), connect(harbour)])
  const desks: Record<OrgId, Desk> = { north: northDesk, harbour: harbourDesk }

  onStep('Opening the response on Stellar')
  const { keys, shares } = dealKeys(2, 3)
  const { result: response } = await lead.ledger.openResponse({
    coordinator: coordinator.publicKey(),
    name: 'Winter response (sandbox)',
    token: nativeToken(TESTNET.networkPassphrase),
    cap: BigInt(CAP) * STROOPS,
    periodSecs: 0n,
    keys,
    partners: [
      { org: north.publicKey(), name: ORGS.north.name },
      { org: harbour.publicKey(), name: ORGS.harbour.name },
    ],
  })

  onStep('Funding both organisations')
  await Promise.all(
    Object.values(desks).map(({ keypair, ledger }) =>
      ledger.fund(response, keypair.publicKey(), keypair.publicKey(), BigInt(BUDGET) * STROOPS),
    ),
  )

  const chainKeys: GuardianKeys = await lead.ledger.guardianKeys(response)
  const guardians: AskGuardian[] = shares.map((share) => {
    const guardian = new Guardian({
      share,
      contractId: CONTRACT_ID,
      operatorOf: (r, org) => lead.ledger.operatorOf(r, org),
    })
    return (req) => guardian.evaluate(req)
  })

  return {
    response,
    async assist(org, number, amount, step) {
      const { keypair, ledger } = desks[org]
      step('Asking the guardians')
      const { tag, blinded, answered } = await deriveTag(
        { contractId: CONTRACT_ID, response, org: keypair.publicKey(), operator: keypair, keys: chainKeys, guardians },
        { issuer: 'DEMO', type: 'ID', number },
      )
      step('Settling on Stellar')
      // Anyone not on the sample cards is paid to the first sample wallet.
      const person = Math.max(0, PEOPLE.findIndex((p) => p.number === number))
      const { result, hash } = await ledger.assist({
        response,
        org: keypair.publicKey(),
        tag,
        payee: wallets[person]!.publicKey(),
        amount: BigInt(amount) * STROOPS,
      })
      return {
        org, number, tag, blinded, answered, hash,
        paid: toUnits(result.paid),
        withheld: toUnits(result.withheld),
        total: toUnits(result.total),
      }
    },
  }
}

export const txUrl = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`
export const contractUrl = `https://stellar.expert/explorer/testnet/contract/${CONTRACT_ID}`
export const short = (hex: string) => `${hex.slice(0, 6)}…${hex.slice(-4)}`
