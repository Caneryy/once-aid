/**
 * Creates a guardian key set. Prints public keys to stdout and writes one
 * private env file per guardian: `node scripts/keygen.ts [threshold] [count] [dir]`.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dealKeys } from '@once/core'

const [threshold = '2', count = '3', dir = '.guardians'] = process.argv.slice(2)
const { keys, shares } = dealKeys(Number(threshold), Number(count))
mkdirSync(dir, { recursive: true, mode: 0o700 })
for (const s of shares) {
  writeFileSync(join(dir, `guardian-${s.index}.env`), `GUARDIAN_INDEX=${s.index}\nGUARDIAN_SECRET=${s.secret}\n`, {
    mode: 0o600,
    flag: 'wx', // Never overwrite a live key.
  })
}
console.log(JSON.stringify(keys, null, 2))
console.error(`Give each file in ${dir}/ to a different guardian, then delete it here.`)
