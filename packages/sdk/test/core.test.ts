import { describe, it } from "node:test";
import { expect } from "./expect.js";
import { bytesToHex, keccak256, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  checkDelivery,
  contentRootOf,
  crypt,
  deriveOrderKey,
  disputeArgs,
  fingerprint,
  lockForOrder,
  makeSample,
  merkleProof,
  merkleRoot,
  orderLeaf,
  orderRootOf,
  verifyMerkleProof,
  verifySample,
} from "../src/core.js";
import { offerFromJson, offerToJson, recoverOfferSigner, signOffer, type Offer } from "../src/offer.js";
import { b64decode, b64encode } from "../src/protocol.js";

const file = new Uint8Array(2582).map((_, i) => (i * 31 + 7) % 251);
const key = keccak256("0x1234") as Hex;

describe("cipher", () => {
  it("round-trips any chunk", () => {
    for (const len of [1, 31, 32, 33, 1024]) {
      const d = file.slice(0, len);
      expect(crypt(crypt(d, key, 5), key, 5)).toEqual(d);
      expect(crypt(d, key, 5)).not.toEqual(crypt(d, key, 6));
    }
  });
});

describe("merkle", () => {
  it("proves every leaf for many sizes and rejects wrong ones", () => {
    for (let n = 1; n <= 17; n++) {
      const leaves = Array.from({ length: n }, (_, i) => keccak256(bytesToHex(new Uint8Array([i]))));
      const root = merkleRoot(leaves);
      for (let i = 0; i < n; i++) {
        expect(verifyMerkleProof(root, leaves[i], i, n, merkleProof(leaves, i))).toBe(true);
        if (n > 1) expect(verifyMerkleProof(root, leaves[(i + 1) % n], i, n, merkleProof(leaves, i))).toBe(false);
      }
    }
  });
});

describe("order lock + delivery check", () => {
  it("honest order opens and matches the fingerprint", () => {
    const fp = fingerprint(file);
    expect(fp.chunkCount).toBe(3);
    const locked = lockForOrder(file, key);
    expect(contentRootOf(locked.plainHashes)).toBe(fp.contentRoot);
    expect(orderRootOf(locked.cipher, locked.plainHashes)).toBe(locked.orderRoot);
    const res = checkDelivery(key, locked.cipher, locked.plainHashes);
    expect(res.ok).toBe(true);
    expect(res.file).toEqual(file);
  });

  it("cheating order is caught and the dispute proof verifies against orderRoot", () => {
    const locked = lockForOrder(file, key, { cheatChunk: 1 });
    // The cheat is invisible before the key: fingerprint still matches.
    expect(contentRootOf(locked.plainHashes)).toBe(fingerprint(file).contentRoot);
    const res = checkDelivery(key, locked.cipher, locked.plainHashes);
    expect(res).toEqual({ ok: false, badIndex: 1 });
    const [, index, cipherHex, plainHash, proof] = disputeArgs(9n, 1, locked.cipher, locked.plainHashes);
    const leaf = orderLeaf(index, keccak256(cipherHex), plainHash);
    expect(verifyMerkleProof(locked.orderRoot, leaf, index, locked.chunkCount, [...proof])).toBe(true);
  });

  it("derives a different key per nonce", () => {
    const s = keccak256("0xabcd");
    expect(deriveOrderKey(s, 1n)).not.toBe(deriveOrderKey(s, 2n));
  });
});

describe("samples", () => {
  it("verifies real pieces and rejects altered ones", () => {
    const fp = fingerprint(file);
    const s = makeSample(file, 2);
    expect(verifySample(fp.contentRoot, fp.chunkCount, s)).toBe(true);
    const altered = { ...s, chunk: (s.chunk.slice(0, -2) + "ff") as Hex };
    expect(verifySample(fp.contentRoot, fp.chunkCount, altered)).toBe(false);
    expect(verifySample(fp.contentRoot, fp.chunkCount, { ...s, index: 1 })).toBe(false);
  });
});

describe("offers", () => {
  it("signs, recovers, and survives the JSON wire format", async () => {
    const acct = privateKeyToAccount(keccak256("0x01"));
    const keyturn = "0xBd2C782E7EC480Cd836955d970e3AB595A1A8Cd0";
    const o: Offer = {
      listingId: 1n,
      contentRoot: fingerprint(file).contentRoot,
      orderRoot: keccak256("0x02"),
      keyCommit: keccak256(key),
      buyer: "0x5A497ddc9523DF9aDbE289CBCB2172f6b98D9137",
      price: 200_000n,
      chunkCount: 3,
      chunkSize: 1024,
      fileLength: 2582n,
      expiry: 2_000_000_000n,
      nonce: 42n,
    };
    const sig = await signOffer(acct, o, 44005, keyturn);
    const back = offerFromJson(JSON.parse(JSON.stringify(offerToJson(o))));
    expect(back).toEqual(o);
    expect(await recoverOfferSigner(back, sig, 44005, keyturn)).toBe(acct.address);
  });

  it("base64 round-trips binary", () => {
    expect(b64decode(b64encode(file))).toEqual(file);
  });
});

describe("free sample allowlist", async () => {
  const { sampleIndices, maxSamples } = await import("../src/seller.js");
  it("is fixed per fingerprint, in range, and capped at a quarter of the pieces", () => {
    const root = fingerprint(file).contentRoot;
    for (const n of [1, 3, 4, 17, 40, 1000]) {
      const a = sampleIndices(root, n);
      expect(a).toEqual(sampleIndices(root, n)); // same answer every time
      expect(a.length).toBe(maxSamples(n));
      expect(a.every((i) => i >= 0 && i < n)).toBe(true);
    }
  });
});
