import { Demo } from './Demo.tsx'
import { HashAttack } from './HashAttack.tsx'
import { Proof } from './Proof.tsx'
import { contractUrl } from './sandbox.ts'

export function App() {
  return (
    <>
      <header className="top">
        <span className="wordmark">Once</span>
        <nav>
          <a href="#hash">Why not hash?</a>
          <a href="#proof">Proof</a>
          <a href={contractUrl}>Contract</a>
        </nav>
      </header>
      <main>
        <section className="hero">
          <h1>Two agencies. One person. Paid once.</h1>
          <p>
            After a disaster, several organisations pay the same people without knowing it. Checking for overlap
            normally means handing over lists of who needs help. Once checks for it on Stellar, and the ID never
            leaves the desk.
          </p>
        </section>
        <Demo />
        <HashAttack />
        <Proof />
        <section className="limits">
          <h2>What it does not do</h2>
          <ul>
            <li>It matches documents, not faces. One person with two different IDs looks like two people.</li>
            <li>It does not check that an ID is genuine. That stays with the organisation at the desk.</li>
            <li>Tags, amounts, wallets and the paying organisation are public. Names and IDs are not.</li>
            <li>It is unaudited and runs on testnet. Do not enter a real person’s ID.</li>
          </ul>
        </section>
      </main>
      <footer>Built for Stellar Hacks: Full Orbit. Apache-2.0.</footer>
    </>
  )
}
