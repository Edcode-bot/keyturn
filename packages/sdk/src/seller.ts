/**
 * Seller service logic, framework-agnostic: plug these handlers into a Node server (apps/seller),
 * Next.js route handlers (apps/web) or any serverless runtime. Stateless: per-order keys are derived
 * from SELLER_SECRET and the offer nonce, so no database is needed.
 */
import { keccak256, toHex, type Hex, type LocalAccount } from "viem";
import { chain } from "@keyturn/config";
import { deriveOrderKey, fingerprint, lockForOrder, makeSample, type Fingerprint } from "./core.js";
import { offerToJson, signOffer, type Offer } from "./offer.js";
import { b64encode, type CatalogEntry, type OrderPackage, type RevealResponse, type SamplesResponse } from "./protocol.js";
import type { KeyturnClient } from "./client.js";

export interface CatalogItem {
  listingId: bigint;
  title: string;
  description: string;
  filename: string;
  mime: string;
  file: Uint8Array;
  /** Demo only: lock this chunk with garbage to show a cheating seller being caught. */
  cheatChunk?: number;
}

export interface SellerConfig {
  items: CatalogItem[];
  secret: Hex;
  account: LocalAccount;
  client: KeyturnClient; // with the seller's wallet, used to reveal keys
  offerTtlSeconds?: number;
}

export class SellerError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

/** Free samples per listing: at most a quarter of the pieces (min 1, max 8). */
export const maxSamples = (chunkCount: number) => Math.min(8, Math.max(1, Math.floor(chunkCount / 4)));

/**
 * The fixed set of pieces a listing gives away free. Derived from the fingerprint, so it never changes
 * (repeat requests cannot collect the whole file) and the seller cannot cherry-pick their best pieces
 * after listing.
 */
export function sampleIndices(contentRoot: Hex, chunkCount: number): number[] {
  const want = maxSamples(chunkCount);
  const picked = new Set<number>();
  for (let i = 0; picked.size < want && i < 10_000; i++) {
    picked.add(Number(BigInt(keccak256(`${contentRoot}${i.toString(16).padStart(8, "0")}` as Hex)) % BigInt(chunkCount)));
  }
  return [...picked].sort((a, b) => a - b);
}

export function createSellerService(cfg: SellerConfig) {
  const fps = new Map<string, Fingerprint>();
  const items = new Map<string, CatalogItem>();
  for (const it of cfg.items) {
    items.set(it.listingId.toString(), it);
    fps.set(it.listingId.toString(), fingerprint(it.file));
  }

  function item(listingId: string) {
    const it = items.get(listingId);
    if (!it) throw new SellerError("Unknown listing", 404);
    return { it, fp: fps.get(listingId)! };
  }

  /** Checks on start-up that each file matches its on-chain fingerprint and belongs to this seller. */
  async function selfCheck(): Promise<string[]> {
    const issues: string[] = [];
    for (const [id, it] of items) {
      const l = await cfg.client.getListing(it.listingId);
      if (l.seller.toLowerCase() !== cfg.account.address.toLowerCase()) issues.push(`listing ${id}: owned by ${l.seller}, not this seller`);
      if (l.contentRoot.toLowerCase() !== fps.get(id)!.contentRoot.toLowerCase()) issues.push(`listing ${id}: file does not match the on-chain fingerprint`);
    }
    return issues;
  }

  async function listListings(): Promise<CatalogEntry[]> {
    return Promise.all(
      [...items.values()].map(async (it) => {
        const fp = fps.get(it.listingId.toString())!;
        const l = await cfg.client.getListing(it.listingId);
        return {
          listingId: it.listingId.toString(),
          title: it.title,
          description: it.description,
          filename: it.filename,
          mime: it.mime,
          contentRoot: fp.contentRoot,
          chunkCount: fp.chunkCount,
          chunkSize: fp.chunkSize,
          fileLength: fp.fileLength,
          price: l.price.toString(),
          bond: l.bond.toString(),
          seller: l.seller,
          maxSamples: maxSamples(fp.chunkCount),
          sampleIndices: sampleIndices(fp.contentRoot, fp.chunkCount),
        };
      }),
    );
  }

  function samples(listingId: string, indices: number[]): SamplesResponse {
    const { it, fp } = item(listingId);
    const allowed = sampleIndices(fp.contentRoot, fp.chunkCount);
    const uniq = indices.length ? [...new Set(indices)] : allowed;
    if (uniq.some((i) => !allowed.includes(i))) {
      throw new SellerError(`Only these pieces are free samples: ${allowed.map((i) => i + 1).join(", ")}`, 403);
    }
    return { listingId, contentRoot: fp.contentRoot, chunkCount: fp.chunkCount, samples: uniq.map((i) => makeSample(it.file, i)) };
  }

  async function createOrder(listingId: string, buyer: Hex): Promise<OrderPackage> {
    const { it, fp } = item(listingId);
    if (!/^0x[0-9a-fA-F]{40}$/.test(buyer)) throw new SellerError("Invalid buyer address");
    const l = await cfg.client.getListing(it.listingId);
    if (!l.active) throw new SellerError("Listing is paused");

    const rand = crypto.getRandomValues(new Uint8Array(16)); // fresh key per order: the key goes public on reveal
    const nonce = BigInt(keccak256(toHex(rand))) >> 128n;
    const key = deriveOrderKey(cfg.secret, nonce);
    const locked = lockForOrder(it.file, key, { cheatChunk: it.cheatChunk });

    const offer: Offer = {
      listingId: it.listingId,
      contentRoot: fp.contentRoot,
      orderRoot: locked.orderRoot,
      keyCommit: locked.keyCommit,
      buyer: buyer as Hex,
      price: l.price,
      chunkCount: fp.chunkCount,
      chunkSize: fp.chunkSize,
      fileLength: BigInt(fp.fileLength),
      expiry: BigInt(Math.floor(Date.now() / 1000) + (cfg.offerTtlSeconds ?? 30 * 60)),
      nonce,
    };
    const signature = await signOffer(cfg.account, offer, chain.id, cfg.client.address);
    return { offer: offerToJson(offer), signature, plainHashes: locked.plainHashes, cipher: locked.cipher.map(b64encode) };
  }

  /** Releases the key for a paid order. Safe to call by anyone: it only reveals if the chain says "Paid". */
  async function releaseKey(orderId: string, nonce: string): Promise<RevealResponse> {
    const order = await cfg.client.getOrder(BigInt(orderId));
    if (order.state === "Revealed" || order.state === "Completed" || order.state === "Slashed") {
      return { orderId, status: "already-revealed" };
    }
    if (order.state !== "Paid") throw new SellerError(`Order is ${order.state}, not paid`);
    if (order.seller.toLowerCase() !== cfg.account.address.toLowerCase()) throw new SellerError("Not this seller's order", 403);
    const key = deriveOrderKey(cfg.secret, BigInt(nonce));
    if (keccak256(key).toLowerCase() !== order.keyCommit.toLowerCase()) throw new SellerError("Nonce does not match this order", 403);
    const tx = await cfg.client.revealKey(BigInt(orderId), key);
    return { orderId, status: "revealed", tx: tx.url };
  }

  return { selfCheck, listListings, samples, createOrder, releaseKey };
}

export type SellerService = ReturnType<typeof createSellerService>;
