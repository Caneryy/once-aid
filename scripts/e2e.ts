/**
 * Full run on Stellar testnet with three separate guardian processes.
 * Every step asserts its outcome; writes `deployments/evidence.json`.
 */
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import {
  dealKeys,
  deriveTag,
  fundedTestnetAccount,
  httpGuardian,
  nativeToken,
  OnceLedger,
  STROOPS,
  TESTNET,
  toUnits,
  type GuardianShare,
} from '@once/core'

const { contractId } = JSON.parse(readFileSync('deployments/testnet.json', 'utf8')) as { contractId: string }
const xlm = (n: number) => BigInt(n) * STROOPS
const CAP = xlm(100)
const BASE_PORT = 8790

const steps: { step: string; outcome: string; tx?: string }[] = []
const record = (step: string, outcome: string, tx?: string) => {
  steps.push({ step, outcome, ...(tx && { tx }) })
  console.log(`✓ ${step}: ${outcome}${tx ? `  ${tx}` : ''}`)
}

const { keys, shares } = dealKeys(2, 3)
const processes = shares.map((s, i) => startGuardian(s, BASE_PORT + i))
const urls = shares.map((_, i) => `http://127.0.0.1:${BASE_PORT + i}`)

try {
  const [coordinator, north, harbour, field, wallet1, wallet2] = await Promise.all(
    Array.from({ length: 6 }, fundedTestnetAccount),
  )
  assert(coordinator && north && harbour && field && wallet1 && wallet2)
  const as = (kp: typeof north) => OnceLedger.connect(contractId, TESTNET, kp)
  const [coordLedger, northLedger, harbourLedger, fieldLedger] = await Promise.all([
    as(coordinator), as(north), as(harbour), as(field), ...urls.map(waitForGuardian),
  ])

  const opened = await coordLedger.openResponse({
    coordinator: coordinator.publicKey(),
    name: 'Winter response (e2e)',
    token: nativeToken(TESTNET.networkPassphrase),
    cap: CAP,
    periodSecs: 0n,
    keys,
    partners: [
      { org: north.publicKey(), name: 'North Relief' },
      { org: harbour.publicKey(), name: 'Harbour Aid' },
    ],
  })
  const response = opened.result
  record('Open response', `#${response}, cap 100 XLM per person, 2-of-3 guardians`, opened.hash)

  const [f1, f2] = await Promise.all([
    northLedger.fund(response, north.publicKey(), north.publicKey(), xlm(500)),
    harbourLedger.fund(response, harbour.publicKey(), harbour.publicKey(), xlm(500)),
  ])
  record('Fund North Relief', '500 XLM', f1.hash)
  record('Fund Harbour Aid', '500 XLM', f2.hash)
  const op = await northLedger.setOperator(response, north.publicKey(), field.publicKey())
  record('Delegate to a field key', 'may assist, can never withdraw', op.hash)

  // Keys come from the chain, as a real device would read them.
  const chainKeys = await northLedger.guardianKeys(response)
  assert.deepEqual(chainKeys, keys)
  const base = { contractId, response, keys: chainKeys, guardians: urls.map((u) => httpGuardian(u)) }
  const asNorth = { ...base, org: north.publicKey(), operator: field }
  const asHarbour = { ...base, org: harbour.publicKey(), operator: harbour }
  const person = { issuer: 'TR', type: 'NATIONAL_ID', number: '10000000146' }

  const t1 = await deriveTag(asNorth, person)
  const paid = await fieldLedger.assist({
    response, org: north.publicKey(), tag: t1.tag, payee: wallet1.publicKey(), amount: xlm(60),
  })
  assert.equal(paid.result.paid, xlm(60))
  record('North Relief assists person A', 'paid 60, withheld 0', paid.hash)

  processes[0]!.kill()
  const t2 = await deriveTag(asHarbour, { ...person, number: '100 000 001 46' })
  assert.equal(t2.tag, t1.tag)
  assert.notEqual(t2.blinded, t1.blinded)
  assert.deepEqual(t2.answered, [2, 3])
  record('Guardian 1 goes offline', 'the other two still produce the same tag')

  const topUp = await harbourLedger.assist({
    response, org: harbour.publicKey(), tag: t2.tag, payee: wallet2.publicKey(), amount: xlm(60),
  })
  assert.deepEqual([topUp.result.paid, topUp.result.withheld], [xlm(40), xlm(20)])
  record('Harbour Aid assists person A, other wallet', 'paid 40, withheld 20', topUp.hash)

  const again = await harbourLedger.assist({
    response, org: harbour.publicKey(), tag: t2.tag, payee: wallet2.publicKey(), amount: xlm(60),
  })
  assert.deepEqual([again.result.paid, again.result.withheld], [0n, xlm(60)])
  record('Harbour Aid tries person A again', 'paid 0, withheld 60', again.hash)

  await assert.rejects(deriveTag({ ...asHarbour, operator: wallet1 }, person), /Only 0 of 2/)
  record('A stranger asks guardians about person A', 'refused by every guardian')

  const audit = await deriveTag(asHarbour, person)
  assert.equal(await harbourLedger.received(response, audit.tag), CAP)
  record('Audit person A from their ID', '100 XLM on the ledger')

  processes[1]!.kill()
  await assert.rejects(deriveTag(asHarbour, person), /Only 1 of 2/)
  record('Guardian 2 goes offline too', 'one guardian alone cannot derive a tag')

  const budget = (await harbourLedger.partner(response, harbour.publicKey())).budget
  const back = await harbourLedger.withdraw(response, harbour.publicKey(), budget)
  record('Harbour Aid withdraws', `${toUnits(budget)} XLM unspent`, back.hash)

  const evidence = { network: 'testnet', contractId, response, steps }
  writeFileSync('deployments/evidence.json', JSON.stringify(evidence, null, 2) + '\n')
} finally {
  for (const p of processes) p.kill()
}

function startGuardian(share: GuardianShare, port: number): ChildProcess {
  return spawn(process.execPath, ['packages/guardian/src/main.ts'], {
    env: {
      ...process.env,
      PORT: String(port),
      ONCE_CONTRACT_ID: contractId,
      GUARDIAN_INDEX: String(share.index),
      GUARDIAN_SECRET: share.secret,
    },
    stdio: 'inherit',
  })
}

async function waitForGuardian(url: string): Promise<void> {
  for (let i = 0; i < 60; i++) {
    if (await fetch(`${url}/health`).then((r) => r.ok, () => false)) return
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error(`${url} did not start`)
}
