import { CAP, short, type AssistOutcome } from './sandbox.ts'

/** The public view: one row per tag, split by who paid. */
export function Ledger({ history }: { history: AssistOutcome[] }) {
  const rows = new Map<string, { north: number; harbour: number }>()
  for (const o of [...history].reverse()) {
    const row = rows.get(o.tag) ?? { north: 0, harbour: 0 }
    row[o.org] += o.paid
    rows.set(o.tag, row)
  }
  const saved = history.reduce((sum, o) => sum + o.withheld, 0)

  return (
    <div className="ledger">
      <header>
        <h2>Stellar</h2>
        <p>The public record: no names, no IDs</p>
      </header>
      {rows.size === 0 ? (
        <p className="empty">People appear here as tags, once a desk has paid them.</p>
      ) : (
        <ul>
          {[...rows].map(([tag, { north, harbour }]) => (
            <li key={tag}>
              <span className="mono">{short(tag)}</span>
              <span>{north + harbour} of {CAP}</span>
              <div className="bar" aria-hidden="true">
                <i className="north" style={{ width: `${(north / CAP) * 100}%` }} />
                <i className="harbour" style={{ width: `${(harbour / CAP) * 100}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="saved">
        <strong>{saved} XLM</strong> of repeat payments stopped
      </p>
    </div>
  )
}
