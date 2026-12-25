# Security and limits

Once is a hackathon prototype. Nobody has audited it.

## Who can learn what

| Party | Sees | Can do with it |
|---|---|---|
| Desk | The ID, its tag, the wallet | Look up what that person received in this response |
| One guardian | A random-looking point, which organisation asked, when | Count requests. It cannot recover or recognise an ID |
| `threshold` guardians together | The full key | Test guessed IDs without limit. **This is the main trust assumption** |
| Public | Tags, amounts, wallets, paying organisation, time | Follow one tag, or one wallet, within a response |

Choose guardians that would not collude and that no single government can compel.

## Known limits

1. **Invented tags.** The contract cannot verify that a tag came from the guardians. Dishonest staff can submit a random tag to hide a repeat, just as they could type an invented ID. Two things limit it: organisations only spend their own budget, and an auditor with the paper record can re-derive a tag and call `received`.
2. **Documents, not people.** Two different IDs for one person give two tags. A typing mistake does too.
3. **Wallets are public.** Reusing a wallet across responses links those payments. Use a new wallet per response, or pay a cash-out agent.
4. **Partners can probe.** An approved desk can test guessed IDs up to its daily quota at each guardian. Quotas are in memory and restart with the process.
5. **Dealer.** `dealKeys` briefly holds the whole guardian key. Production needs distributed key generation.
6. **Fixed keys.** A response cannot change its guardians. If keys leak, close it and open another.
7. **Token choice.** The coordinator picks the token. A hostile token can only harm the response that uses it, because budgets are tracked per response.
8. **Storage lifetime.** Records are kept alive for 120 days after each write. Archived entries are restored, not lost, on Stellar.

## Checks in place

- Points from the network are checked for curve, subgroup and infinity before use, so a guardian's share cannot leak through small-order points.
- Devices take guardian public keys from the contract and verify every answer with a pairing check.
- Requests to guardians are signed by the operator key, expire after 60 seconds and are checked against the live partner list.
- Tags are bound to one contract and one response, so they cannot be linked across responses.
- A property test runs 300 random payments and checks that nobody exceeds the cap and that the contract's balance always equals its partners' budgets.
