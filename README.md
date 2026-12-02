<p align="center"><img src="brand/logo.svg" width="96" alt="Keyturn logo"></p>

# Keyturn

**A stablecoin checkout for digital goods, for people and AI agents.**

A payment that only completes when delivery is proven. The buyer pays in tUSD8 on the QDay Aevum
testnet; the seller is paid only after releasing the key to exactly the file that was advertised. If
the file doesn't match, the buyer shows the contract one bad piece, and the contract itself refunds
the buyer and hands over the seller's deposit. No judge, no arbiter. *You pay, and the key turns.*

> Status: in active development for the Aevum Builder Challenge #1 (QDay, DoraHacks).
> Tracks: Decentralized Payments · Digital Ownership · Native AI Assistants. Progress: [PLAN.md](PLAN.md).

## How it works (plain language)

1. **Lock** — the seller scrambles the file and publishes its fingerprint, plus a deposit.
2. **Inspect** — the buyer gets the scrambled copy free and checks random sample pieces.
3. **Pay** — the buyer pays the contract (not the seller). The seller gives the key to the contract.
   No key, no money: if the key never comes, the buyer is refunded automatically.
4. **Prove** — the buyer's app unscrambles and checks the file in seconds. Correct: the seller is paid
   after a short checking window. Fake: one bad piece is proof, and the contract refunds the buyer and
   pays them the seller's deposit, in one transaction.

An AI assistant can do all four steps on its own, inside a spending cap its owner sets and can cancel.

## Repository layout

| Path | What |
|---|---|
| `contracts/` | Foundry (Solidity 0.8.24, Shanghai EVM) — the Keyturn contract and tests |
| `packages/config/` | All chain-specific values in one file (chain, RPC, explorer, token) |
| `packages/sdk/` | TypeScript: chunking, encryption, Merkle proofs, offers, dispute proofs |
| `apps/seller/` | Seller service |
| `apps/agent/` | Command-line buying agent |
| `apps/mcp/` | MCP server for AI assistants |
| `apps/web/` | Website (Next.js) |
| `brand/` | Logo and colours |

## Network

QDay Aevum Testnet · chain ID 44005 · RPC `https://rpc-test.qday.info` ·
explorer https://explorer-test.qday.info · tUSD8 `0x456569838f1d43009A91ebA4263147Afd7233483` (6 decimals).

Contract addresses, transaction links, architecture diagram, setup steps, known limits and roadmap
will be added here as the build progresses.

## Credits

Dispute design based on **FairSwap** (Dziembowski, Eckey, Faust, CCS 2018). Built with reference to
the **Aevum Starter Kit** (MIT, PQA Labs). See [NOTICE.md](NOTICE.md).

## Licence

MIT — see [LICENSE](LICENSE).
