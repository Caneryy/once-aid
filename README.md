# Once

**Aid organisations stop paying the same person twice, without telling each other who anyone is.**

After a disaster, several organisations hand out cash in the same city. People get paid twice by accident while others get nothing. Finding the overlap normally means pooling lists of vulnerable people in one database. Once finds it on Stellar, and the ID number never leaves the desk where it was typed.

Runs on Stellar testnet, unaudited.

![Two desks and the public ledger](docs/demo.png)

- **Live demo:** [caneryy.github.io/once-aid](https://caneryy.github.io/once-aid/), no wallet needed
- **Contract:** [`CD3JIVLDAC7WKQSI5MD3OVNOMQCQKNYOYABLYEI3K4KTWDRYG2YVXEOZ`](https://stellar.expert/explorer/testnet/contract/CD3JIVLDAC7WKQSI5MD3OVNOMQCQKNYOYABLYEI3K4KTWDRYG2YVXEOZ)
- **Video:** [`docs/demo.mp4`](docs/demo.mp4)

## Try it

Open the [live demo](https://caneryy.github.io/once-aid/), or run it yourself with Node 22.18 or newer. No wallet, key or `.env`.

```bash
npm install
npm run dev
```

Press **Open the desks** and wait about 20 seconds while the page creates its own testnet accounts. Then:

1. At North Relief, pay Amina 60 XLM.
2. At Harbour Aid, pay Amina 60 XLM. Only 40 goes out, because the limit is 100 per person.
3. Pay her there again. Nothing goes out, and the ledger records what was held back.

Every payment links to its transaction.

## The problem is real

The World Food Programme runs a central system for this, Building Blocks. [WFP reports](https://www.wfp.org/building-blocks) that it has avoided US$324 million of unintended overlapping assistance since 2022. It works because everyone trusts one operator. Once is for the groups that cannot or will not do that: local organisations, municipalities and agencies whose rules forbid sharing beneficiary lists.

## How it works

```mermaid
sequenceDiagram
  participant D as Desk device
  participant G as Guardians (2 of 3)
  participant S as Once contract
  participant P as Person's wallet
  D->>D: hash ID to a curve point, multiply by random r
  D->>G: blinded point, signed by the desk
  G->>S: is this desk an active partner?
  G-->>D: point × key share
  D->>D: check answers against on-chain keys, combine, remove r
  Note over D: tag = same for this person at every desk
  D->>S: assist(tag, wallet, amount)
  S->>S: how much has this tag received?
  S->>P: pays at most what is left
```

**Why not hash the ID?** There are about 900 million valid Turkish national IDs. The demo page reverses such hashes in a browser tab. Once uses a threshold oblivious PRF on BLS12-381: testing one guess takes answers from two independent guardians, each with a daily limit per organisation, and the guardians never see what they are answering.

**Why Stellar?** The check and the payment are one atomic call, so two desks cannot both pay in the gap between them. Any Stellar asset works through its token contract, USDC included. Each organisation keeps its own budget on the ledger and can withdraw it at any time.

## What the contract guarantees

- A tag never receives more than the cap per period, across all partners.
- A partner spends only its own budget. Field keys can pay but never withdraw.
- A blocked repeat is a successful call that pays zero, so it leaves a public record.
- The coordinator can suspend partners or close the response, but cannot touch anyone's money.

What it does **not** guarantee is in [docs/SECURITY.md](docs/SECURITY.md). Read it before relying on anything here.

## Evidence

`npm run e2e` starts three guardian processes, runs the whole story on testnet and asserts every result. The last run is in [`deployments/evidence.json`](deployments/evidence.json).

| Step | Result | Transaction |
|---|---|---|
| North Relief assists person A | paid 60, withheld 0 | [`3bc8e155…`](https://stellar.expert/explorer/testnet/tx/3bc8e1558ac87d382b2ebbf1f7cbf75dbbbc4cfc39b503b1f4ab6725e16db371) |
| Guardian 1 is shut down | the other two give the same tag | |
| Harbour Aid assists person A, different wallet | paid 40, withheld 20 | [`a4d8abe8…`](https://stellar.expert/explorer/testnet/tx/a4d8abe88d4103ef6fe572441ca811758ce3c766e1703bf4c69e793e65f46f0a) |
| Harbour Aid tries again | paid 0, withheld 60 | [`504ec175…`](https://stellar.expert/explorer/testnet/tx/504ec175b7d6ec947722c1c7a51dc3e7889ba7f1034700cc941060e7510aad8a) |
| Guardian 2 is shut down too | one guardian cannot derive a tag | |

## What is real and what is a stand-in

| Part | Status |
|---|---|
| Contract, limits, payments | Real, on testnet |
| Blinding, threshold evaluation, verification | Real |
| Guardian HTTP server | Real, used by `npm run e2e` |
| Guardians on the demo page | Same code, but all three run inside the page |
| Guardian key creation | Single dealer; production needs distributed key generation |
| Money | Testnet XLM |
| People, organisations, IDs | Invented |

## Code

| Path | What it is |
|---|---|
| [`contracts/once`](contracts/once/src/lib.rs) | Soroban contract |
| [`packages/core`](packages/core/src) | OPRF, guardian logic, typed contract client |
| [`packages/guardian`](packages/guardian/src) | Guardian HTTP server |
| [`apps/web`](apps/web/src) | Demo |

```bash
cargo test          # contract
npm test            # cryptography and guardians
npm run typecheck
npm run e2e         # testnet, about 40 seconds
```

To deploy your own contract, run `stellar contract build`, then `npm run deploy`. To run a real guardian set, `npm run guardians` writes one private file per guardian; start each with:

```bash
ONCE_CONTRACT_ID=C... node --env-file=.guardians/guardian-1.env packages/guardian/src/main.ts
```

## Related work on Stellar

[Attestless Aid](https://github.com/gabrielantonyxaviour/attestless-aid) and [AidOS](https://github.com/Kingnanaweb3/AidOs) use zero-knowledge proofs so that a recipient on one organisation's list can claim only once. The recipient holds a secret issued for that list. Two organisations issue two secrets, so an overlap between them stays invisible. Once derives the tag from the person's existing ID, so it matches across organisations that never exchanged anything.

## Licence

Apache-2.0
