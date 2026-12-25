# ZEC X-Ray

**What can a stranger actually see in your Zcash transaction?** Put a real one on the light box and find out. Every square is one byte. Bright ones tell a stranger something. Dim static doesn't.

![A transparent payment next to a shielded one: one is lit up, the other is static](docs/screenshot.png)

## Try this first

1. Look at the two films at the top. Same coin, very different X-rays.
2. Tap **Going in** and **Coming out**. This is where people get surprised: the amount shows at the door.
3. Scroll to **Don't trust us, check the ID** and flip a byte. Change an amount and the ID breaks. Change a proof and it doesn't move (that's on purpose).
4. Under **Fresh off the chain**, tap any square to X-ray a recent transaction. Or paste an ID.

## How it works

- Your browser downloads the raw transaction and reads it byte by byte: version 5 ([ZIP 225](https://zips.z.cash/zip-0225)), version 6 ([ZIP 229](https://zips.z.cash/zip-0229)) and version 7 ([ZIP 248](https://zips.z.cash/zip-0248), with post-quantum outputs from [ZIP 273](https://zips.z.cash/zip-0273)). If a single byte is left over or missing, it says so instead of guessing.
- For versions 5 and 6 it rebuilds the transaction ID from those bytes with its own BLAKE2b-256 ([ZIP 244](https://zips.z.cash/zip-0244)) and shows the whole hash tree. Version 7 IDs are not recomputed yet.
- "Readable" means bytes a stranger learns something from: amounts, addresses, transparent scripts, block numbers and switches. Encrypted notes, proofs, random-looking commitments, signatures on shielded spends and packaging are not counted.
- No build step, no framework, no tracking. Plain HTML, CSS and JavaScript.

## Where the data comes from

- [zecblock.com](https://zecblock.com/docs) public API (no key). [ccnodes.net](https://ccnodes.net/explorer/zcash/api) is the backup for single transactions.
- The values of coins being spent are not inside a transaction's bytes, so those (and the fee that depends on them) come from the data source.
- `data/snapshot.json` holds four real examples and a list of recent transactions, with the time they were saved. The examples always come from this file and the page says so. If the live list can't load, the page shows the saved one and labels it.

## What it can't tell you

- It reads one transaction. It does not link transactions, follow money or say who owns an address. That's deliberate.
- Shielded does not mean invisible: the time, size, fee and the fact that it happened are public, and so is any amount going into or out of a shielded pool.
- It knows nothing about IP addresses, exchange records or what your wallet leaks elsewhere.
- Rebuilding an ID shows the bytes match that ID. It does not check proofs or signatures, and it does not prove the transaction is in the chain. A node does that.
- Transactions older than version 5 are not supported.

## Run it

```sh
npm run serve      # then open http://localhost:8080
npm test           # Node 20 or newer, no packages to install
npm run snapshot   # refresh the saved examples from the live chain
```

## Related work

Worth your time: [Tells](https://luoy16002-svg.github.io/tells/) checks how your own wallet history can be linked, [ZecStats](https://zecstats.org/) tracks pool balances, and [zec.guide](https://zec.guide/) explains the upgrades. ZEC X-Ray is about one thing: showing what is inside a single transaction.

Not affiliated with any Zcash organisation. Not financial advice. MIT licence.
