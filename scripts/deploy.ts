/** Uploads and deploys the contract to testnet; writes `deployments/testnet.json`. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { BASE_FEE, contract, Operation, rpc, TransactionBuilder } from '@stellar/stellar-sdk'
import { fundedTestnetAccount, TESTNET } from '@once/core'

const wasm = readFileSync(process.argv[2] ?? 'target/wasm32v1-none/release/once.wasm')
const wasmHash = createHash('sha256').update(wasm).digest('hex')
const deployer = await fundedTestnetAccount()
const { rpcUrl, networkPassphrase } = TESTNET
const options = {
  rpcUrl,
  networkPassphrase,
  publicKey: deployer.publicKey(),
  ...contract.basicNodeSigner(deployer, networkPassphrase),
}

const server = new rpc.Server(rpcUrl)
const upload = await server.prepareTransaction(
  new TransactionBuilder(await server.getAccount(deployer.publicKey()), { fee: BASE_FEE, networkPassphrase })
    .addOperation(Operation.uploadContractWasm({ wasm }))
    .setTimeout(60)
    .build(),
)
upload.sign(deployer)
const { hash: uploadTx } = await server.sendTransaction(upload)
const uploaded = await server.pollTransaction(uploadTx, { attempts: 30 })
if (uploaded.status !== 'SUCCESS') throw new Error(`Upload failed: ${uploaded.status}`)

const deployment = await contract.Client.deploy(null, { ...options, wasmHash })
const sent = await deployment.signAndSend()
const contractId = sent.result.options.contractId

mkdirSync('deployments', { recursive: true })
const record = { network: 'testnet', contractId, wasmHash, uploadTx, deployTx: sent.sendTransactionResponse?.hash }
writeFileSync('deployments/testnet.json', JSON.stringify(record, null, 2) + '\n')
console.log(record)
