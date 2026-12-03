# Keyturn protocol specification

Everything needed to build a compatible seller or buyer. The Solidity reference is
[`contracts/src/KeyturnLib.sol`](../contracts/src/KeyturnLib.sol); the TypeScript reference is
[`packages/sdk/src/core.ts`](../packages/sdk/src/core.ts). A live test checks that the two agree
([`packages/sdk/test/onchain.test.ts`](../packages/sdk/test/onchain.test.ts)).

All hashes are keccak256. `‖` is byte concatenation. Integers are big-endian.

## 1. Fingerprint (per file, public, permanent)

1. Split the file into chunks of `chunkSize = 1024` bytes. The last chunk may be shorter.
2. `plainHash_i = keccak256(chunk_i)`
3. `contentLeaf_i = keccak256(0x00 ‖ uint32(i) ‖ plainHash_i)`
4. `contentRoot` = Merkle root of the content leaves (section 3).

`contentRoot` is the listing's identity. It is what a buyer pays for, what receipts and ratings attach
to, and what free samples are proven against.

## 2. Per-order lock

The key becomes public when it is revealed, so every order uses a fresh key and its own ciphertext.

1. Key `k`: 32 random bytes. The reference seller derives `k = keccak256(abi.encode(sellerSecret, nonce))`
   so it needs no database. `keyCommit = keccak256(k)`.
2. Keystream block `j` of chunk `i`: `keccak256(k ‖ uint32(i) ‖ uint32(j))` (40-byte preimage).
3. `cipher_i = chunk_i XOR keystream_i`, same length as the chunk.
4. `orderLeaf_i = keccak256(0x00 ‖ uint32(i) ‖ keccak256(cipher_i) ‖ plainHash_i)`
5. `orderRoot` = Merkle root of the order leaves.

## 3. Merkle trees

- Binary. Leaves are padded with `bytes32(0)` up to the next power of two.
- Inner node: `keccak256(0x01 ‖ left ‖ right)`. The `0x00` / `0x01` prefixes separate leaves from nodes.
- A proof lists siblings bottom-up; bit `k` of the leaf index says whether the node is a right child at
  level `k`. A proof must have exactly `ceil(log2(leafCount))` elements.

## 4. Offer (EIP-712, signed by the seller)

Domain: `name "Keyturn"`, `version "1"`, `chainId`, `verifyingContract` = the Keyturn contract.

```
Offer(uint256 listingId,bytes32 contentRoot,bytes32 orderRoot,bytes32 keyCommit,address buyer,
      uint256 price,uint32 chunkCount,uint32 chunkSize,uint64 fileLength,uint64 expiry,uint256 nonce)
```

The contract accepts an offer only if it is signed by the listing's seller, names the paying buyer,
matches the listing's `contentRoot` and price, has not expired, and its nonce is unused.

## 5. What the buyer checks before paying

From the seller, off-chain: all `cipher_i`, the list of `plainHash_i`, the offer and its signature.

- Merkle root of the content leaves built from `plainHash_i` equals the on-chain `contentRoot`.
- Merkle root of the order leaves built from the received `cipher_i` equals the offer's `orderRoot`.
- Signature recovers to the listing's seller; price equals the on-chain price; buyer is me; not expired.

After these checks, the only thing the buyer does not know is whether the ciphertext decrypts to the
advertised plaintext. That is exactly what the dispute settles.

## 6. On-chain lifecycle

```
          pay / payWithPermit / payWithAuthorization / payFromMandate
None ───────────────────────────────────────────────────────────────▶ Paid
Paid ──revealKey(k), keccak256(k) == keyCommit──────────────────────▶ Revealed
Paid ──refundIfNoReveal, after revealWindow─────────────────────────▶ Refunded   (buyer made whole)
Revealed ──confirm (buyer) or finalize (anyone, after disputeWindow)▶ Completed  (seller paid, receipt minted)
Revealed ──dispute(i, cipher_i, plainHash_i, proof), in the window──▶ Slashed    (buyer: price + seller bond)
```

`dispute` succeeds only if: the leaf `(i, keccak256(cipher_i), plainHash_i)` is in `orderRoot`, and
`keccak256(cipher_i XOR keystream_i(k)) != plainHash_i`. Otherwise it reverts, so a false claim cannot
take a seller's deposit.

Money never leaves the contract except by one of these transitions. There is no admin and no upgrade
path; windows and the fee are fixed at deployment.

## 7. Free samples

A listing's free pieces are fixed by its fingerprint: take `keccak256(contentRoot ‖ uint32(n)) mod chunkCount`
for `n = 0, 1, …` until `max(1, min(8, floor(chunkCount / 4)))` distinct indices are found. The seller
returns those plaintext chunks with Merkle proofs against `contentRoot`. Because the set never changes,
repeated requests cannot collect the file, and a seller cannot choose their best pieces after listing.

## 8. Agent mandates

`createMandate(agent, maxPerOrder, dailyCap, expiry, allowedSellers)` lets `agent` call
`payFromMandate`, which spends from the owner's balance held in the contract. Checked on every purchase:
caller is the agent, not revoked, not expired, `price <= maxPerOrder`, rolling 24-hour spend
`+ price <= dailyCap`, seller allowed. Refunds and slashed bonds credit the owner's balance. The agent
has no way to withdraw. `revokeMandate` takes effect in the same block.

## 9. Seller service HTTP interface

| Method | Path | Returns |
|---|---|---|
| GET | `/listings` | catalog: title, description, file facts, fingerprint, free sample indices |
| GET | `/listings/:id/samples` | the free pieces with Merkle proofs |
| POST | `/orders` `{listingId, buyer}` | signed offer, `plainHashes`, base64 `cipher` chunks |
| POST | `/orders/:id/reveal` `{nonce}` | reveals the key on-chain if the chain shows the order as Paid |

A listing's on-chain `metadataURI` is the base URL of its seller service.
