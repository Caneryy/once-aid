import evidence from '../../../deployments/evidence.json'
import { short, txUrl } from './sandbox.ts'

/** The recorded run of `scripts/e2e.ts`, with three separate guardian processes. */
export function Proof() {
  return (
    <section className="proof" id="proof">
      <h2>A recorded run, with guardians as separate processes</h2>
      <p>
        The desks above run their guardians inside this page. This run asked three guardian processes over HTTP,
        and two of them were shut down on the way. <code>npm run e2e</code> repeats it.
      </p>
      <ol>
        {evidence.steps.map((s) => (
          <li key={s.step}>
            <span>{s.step}</span>
            <span>{s.outcome}</span>
            {'tx' in s && s.tx ? <a className="mono" href={txUrl(s.tx)}>{short(s.tx)}</a> : <span className="off">off-chain</span>}
          </li>
        ))}
      </ol>
    </section>
  )
}
