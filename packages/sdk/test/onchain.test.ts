/**
 * Cross-checks the TypeScript SDK against the LIVE contract and the real demo orders on Aevum testnet.
 * Needs network access: RUN_NETWORK=1 pnpm --filter @keyturn/sdk test
 */
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { expect } from "./expect.js";
import { keccak256, type Hex } from "viem";
import { chain } from "@keyturn/config";
import { KeyturnClient } from "../src/client.js";
import { checkDelivery, contentRootOf, fingerprint, orderRootOf } from "../src/core.js";
import { offerDigest, type Offer } from "../src/offer.js";
import { keyturnAbi } from "../src/abi.js";

const run = process.env.RUN_NETWORK === "1";
const root = new URL("../../../", import.meta.url);
const csv = new Uint8Array(readFileSync(new URL("demo/aevum-blocks-sample.csv", root)));

describe("SDK vs live Aevum contract", { skip: !run }, () => {
  const client = new KeyturnClient();

  it("fingerprint of the demo CSV equals listing #1's on-chain contentRoot", async () => {
    const l = await client.getListing(1n);
    expect(fingerprint(csv).contentRoot).toBe(l.contentRoot);
  });

  it("EIP-712 offer digest matches the contract's offerDigest()", async () => {
    const o: Offer = {
      listingId: 1n,
      contentRoot: fingerprint(csv).contentRoot,
      orderRoot: keccak256("0x77"),
      keyCommit: keccak256("0x88"),
      buyer: "0x5A497ddc9523DF9aDbE289CBCB2172f6b98D9137",
      price: 200_000n,
      chunkCount: 4,
      chunkSize: 1024,
      fileLength: 3248n,
      expiry: 1_900_000_000n,
      nonce: 123456789n,
    };
    const onchain = await client.publicClient.readContract({
      address: client.address,
      abi: keyturnAbi,
      functionName: "offerDigest",
      args: [o],
    });
    expect(offerDigest(o, chain.id, client.address)).toBe(onchain);
  });

  // demo-out files are the ciphertexts the buyer received in the Stage 3 run (kept locally, not in git).
  const offerFile = (n: number) => new URL(`contracts/demo-out/offer-${n}.json`, root);
  const loadCipher = (n: number) => {
    const j = JSON.parse(readFileSync(offerFile(n), "utf8"));
    const toBytes = (h: string) => new Uint8Array(Buffer.from(h.slice(2), "hex"));
    return { cipher: (j.cipher as string[]).map(toBytes), plainHashes: j.plainHashes as Hex[] };
  };

  it("order #1 (honest): SDK opens it with the on-chain key and gets the CSV", { skip: !existsSync(offerFile(1)) }, async () => {
    const o = await client.getOrder(1n);
    const { cipher, plainHashes } = loadCipher(1);
    expect(orderRootOf(cipher, plainHashes)).toBe(o.orderRoot);
    expect(contentRootOf(plainHashes)).toBe(o.contentRoot);
    const res = checkDelivery(o.key, cipher, plainHashes);
    expect(res.ok).toBe(true);
    expect(res.file).toEqual(csv);
  });

  it("order #2 (cheat): SDK finds the same bad piece the contract slashed", { skip: !existsSync(offerFile(2)) }, async () => {
    const o = await client.getOrder(2n);
    expect(o.state).toBe("Slashed");
    const { cipher, plainHashes } = loadCipher(2);
    expect(orderRootOf(cipher, plainHashes)).toBe(o.orderRoot);
    expect(checkDelivery(o.key, cipher, plainHashes)).toEqual({ ok: false, badIndex: 2 });
  });

  it("reads contract events in 1,000-block windows", async () => {
    const evs = await client.getEvents();
    const names = evs.map((e) => e.eventName);
    expect(names).toContain("OrderPaid");
    expect(names).toContain("SellerSlashed");
  });
});
