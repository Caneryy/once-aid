import { ORGS, short, type AssistOutcome } from './sandbox.ts'

/** Shows, for the last payment, the actual values each party received. */
export function WhoSaw({ last }: { last: AssistOutcome | undefined }) {
  if (!last) return null
  return (
    <div className="whosaw">
      <h2>Who saw what in that payment</h2>
      <dl>
        <div>
          <dt>{ORGS[last.org].name}’s device</dt>
          <dd className="mono">{last.number}</dd>
          <dd>The ID. It stays here.</dd>
        </div>
        <div>
          <dt>Guardians {last.answered.join(' and ')}</dt>
          <dd className="mono">{short(last.blinded)}</dd>
          <dd>A scrambled point. Pay the same person again and it is different.</dd>
        </div>
        <div>
          <dt>Stellar</dt>
          <dd className="mono">{short(last.tag)}</dd>
          <dd>A tag. Same person, same tag, at every desk in this response.</dd>
        </div>
      </dl>
    </div>
  )
}
