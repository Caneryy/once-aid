import { useId, useState, type FormEvent } from 'react'
import { ORGS, PEOPLE, txUrl, type AssistOutcome, type OrgId } from './sandbox.ts'

interface Props {
  org: OrgId
  ready: boolean
  onAssist: (org: OrgId, number: string, amount: number, onStep: (s: string) => void) => Promise<AssistOutcome>
}

export function Desk({ org, ready, onAssist }: Props) {
  const [number, setNumber] = useState<string>(PEOPLE[0].number)
  const [amount, setAmount] = useState('60')
  const [step, setStep] = useState<string | null>(null)
  const [outcome, setOutcome] = useState<AssistOutcome | null>(null)
  const [error, setError] = useState<string | null>(null)
  const id = useId()

  const choose = (value: string) => {
    setNumber(value)
    setOutcome(null)
    setError(null)
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    setOutcome(null)
    setError(null)
    setStep('Asking the guardians')
    try {
      setOutcome(await onAssist(org, number, Number(amount), setStep))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setStep(null)
    }
  }

  const { name, place } = ORGS[org]
  return (
    <form className={`desk ${org}`} onSubmit={submit} aria-label={`${name} desk`}>
      <header>
        <h2>{name}</h2>
        <p>{place}</p>
      </header>
      <fieldset disabled={!ready || step !== null}>
        <div className="people" role="group" aria-label="Sample people">
          {PEOPLE.map((p) => (
            <button type="button" key={p.number} aria-pressed={number === p.number} onClick={() => choose(p.number)}>
              {p.name}
            </button>
          ))}
        </div>
        <label htmlFor={`${id}-n`}>ID number</label>
        <input id={`${id}-n`} className="mono" value={number} required maxLength={40} autoComplete="off" onChange={(e) => choose(e.target.value)} />
        <label htmlFor={`${id}-a`}>Amount in XLM</label>
        <input id={`${id}-a`} type="number" min="1" max="1000" step="1" required value={amount} onChange={(e) => setAmount(e.target.value)} />
        <button className="pay">{step ? `${step}…` : 'Check and pay'}</button>
      </fieldset>
      <div className="result" aria-live="polite">
        {outcome && <Outcome o={outcome} name={name} />}
        {error && <p className="error">Nothing was paid. {error}</p>}
      </div>
    </form>
  )
}

function Outcome({ o, name }: { o: AssistOutcome; name: string }) {
  const link = <a href={txUrl(o.hash)}>See transaction</a>
  if (o.paid === 0) {
    return (
      <div className="slip stopped">
        <strong>Already helped</strong>
        <p>{o.withheld} XLM stays with {name} for someone else. {link}</p>
      </div>
    )
  }
  return (
    <div className="slip">
      <strong>Paid {o.paid} XLM</strong>
      <p>
        {o.withheld > 0 && `The other ${o.withheld} XLM is over this person’s limit. `}
        {link}
      </p>
    </div>
  )
}
