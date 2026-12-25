import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { useState } from 'react'

const DIGITS = 6
const SPACE = 10 ** DIGITS
/** 9 free digits, the first not zero; the last two are checksums. */
const TURKISH_IDS = 900_000_000

const hash = (n: number) => bytesToHex(sha256(utf8ToBytes(String(n).padStart(DIGITS, '0'))))

interface Run {
  target: string
  tried: number
  found?: string
  perSecond?: number
}

export function HashAttack() {
  const [run, setRun] = useState<Run | null>(null)
  const running = run !== null && run.found === undefined

  async function attack() {
    const target = hash(Math.floor(Math.random() * SPACE))
    const startedAt = performance.now()
    setRun({ target, tried: 0 })
    for (let n = 0; n < SPACE; n++) {
      if (hash(n) === target) {
        const perSecond = (n + 1) / ((performance.now() - startedAt) / 1_000)
        setRun({ target, tried: n + 1, found: String(n).padStart(DIGITS, '0'), perSecond })
        return
      }
      if (n % 20_000 === 0) {
        setRun({ target, tried: n })
        await new Promise((r) => setTimeout(r)) // Let the page repaint.
      }
    }
  }

  return (
    <section className="attack" id="hash">
      <div>
        <h2>Why not just hash the ID?</h2>
        <p>
          Because there are too few IDs. Anyone can hash every possible number and look for a match. Press the button
          and this tab will undo the hash of a random {DIGITS}-digit ID.
        </p>
        <p>
          In Once, testing a single guess takes signed answers from two independent guardians, and each organisation
          has a daily limit.
        </p>
      </div>
      <div className="crack">
        <button onClick={attack} disabled={running}>{running ? 'Guessing…' : 'Crack a hashed ID'}</button>
        {run && (
          <div role="status">
            <p className="mono">{run.target.slice(0, 24)}…</p>
            {run.found ? (
              <>
                <p className="found mono">{run.found}</p>
                <p>
                  Found after {run.tried.toLocaleString('en')} guesses. At this speed, every valid Turkish national ID
                  would take {duration(TURKISH_IDS / run.perSecond!)} in one browser tab.
                </p>
              </>
            ) : (
              <p>{run.tried.toLocaleString('en')} guesses</p>
            )}
          </div>
        )}
      </div>
    </section>
  )
}

function duration(seconds: number): string {
  const minutes = seconds / 60
  if (minutes < 90) return `about ${Math.ceil(minutes)} minutes`
  return `about ${Math.round(minutes / 60)} hours`
}
