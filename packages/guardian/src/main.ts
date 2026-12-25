import { Guardian, OnceLedger, TESTNET } from '@once/core'
import { guardianServer } from './server.ts'

const env = (name: string): string => {
  const value = process.env[name]
  if (!value) throw new Error(`Missing environment variable ${name}`)
  return value
}

const contractId = env('ONCE_CONTRACT_ID')
const share = { index: Number(env('GUARDIAN_INDEX')), secret: env('GUARDIAN_SECRET') }
const port = Number(process.env.PORT ?? 8787)

const ledger = await OnceLedger.connect(contractId, {
  rpcUrl: process.env.STELLAR_RPC_URL ?? TESTNET.rpcUrl,
  networkPassphrase: process.env.STELLAR_NETWORK_PASSPHRASE ?? TESTNET.networkPassphrase,
})
const guardian = new Guardian({
  share,
  contractId,
  operatorOf: (response, org) => ledger.operatorOf(response, org),
  dailyQuota: Number(process.env.DAILY_QUOTA ?? 5_000),
})
guardianServer(guardian).listen(port, () => console.log(`Guardian ${share.index} listening on :${port}`))
