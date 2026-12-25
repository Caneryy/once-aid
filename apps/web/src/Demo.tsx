import { useRef, useState } from 'react'
import { Desk } from './Desk.tsx'
import { Ledger } from './Ledger.tsx'
import { CAP, createSandbox, type AssistOutcome, type OrgId, type Sandbox } from './sandbox.ts'
import { WhoSaw } from './WhoSaw.tsx'

type Setup = { state: 'idle' } | { state: 'working'; step: string } | { state: 'failed'; reason: string } | { state: 'ready'; sandbox: Sandbox }

export function Demo() {
  const [setup, setSetup] = useState<Setup>({ state: 'idle' })
  const [history, setHistory] = useState<AssistOutcome[]>([])
  const desks = useRef<HTMLDivElement>(null)

  async function start() {
    try {
      const sandbox = await createSandbox((step) => setSetup({ state: 'working', step }))
      setSetup({ state: 'ready', sandbox })
      desks.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    } catch (e) {
      setSetup({ state: 'failed', reason: e instanceof Error ? e.message : String(e) })
    }
  }

  const sandbox = setup.state === 'ready' ? setup.sandbox : null
  const assist = async (org: OrgId, number: string, amount: number, onStep: (s: string) => void) => {
    const outcome = await sandbox!.assist(org, number, amount, onStep)
    setHistory((h) => [outcome, ...h])
    return outcome
  }

  return (
    <section className="demo" ref={desks}>
      <div className="status" role="status">
        {setup.state === 'idle' && (
          <>
            <button className="start" onClick={start}>Open the desks</button>
            <span>Real testnet transactions. No wallet needed, takes about 20 seconds.</span>
          </>
        )}
        {setup.state === 'working' && <span className="busy">{setup.step}…</span>}
        {setup.state === 'failed' && (
          <>
            <button className="start" onClick={start}>Try again</button>
            <span>Setup stopped: {setup.reason}</span>
          </>
        )}
        {sandbox && (
          <span>
            Response #{sandbox.response} is open. Each person may receive {CAP} XLM in total. Pay Amina at one desk,
            then at the other.
          </span>
        )}
      </div>
      <div className="floor">
        <Desk org="north" ready={!!sandbox} onAssist={assist} />
        <Ledger history={history} />
        <Desk org="harbour" ready={!!sandbox} onAssist={assist} />
      </div>
      <WhoSaw last={history[0]} />
    </section>
  )
}
