/**
 * The buyer's side of a Keyturn purchase, end to end. Used by the CLI agent, the website and the MCP
 * server. Every safety check runs here, automatically — never rely on a person checking by hand.
 */
import { formatUnits, type Address, type Hex } from "viem";
import { chain, stablecoin } from "@keyturn/config";
import { checkDelivery, contentRootOf, disputeArgs, orderRootOf, verifySample } from "./core.js";
import { offerFromJson, recoverOfferSigner, type Offer } from "./offer.js";
import { b64decode, type CatalogEntry, type OrderPackage, type RevealResponse, type SamplesResponse } from "./protocol.js";
import { explainError, type KeyturnClient, type TxResult } from "./client.js";

export type Step =
  | { step: "offer"; message: string }
  | { step: "checked"; message: string }
  | { step: "paid"; message: string; tx: TxResult; orderId: bigint }
  | { step: "key"; message: string }
  | { step: "opened"; message: string }
  | { step: "confirmed"; message: string; tx: TxResult }
  | { step: "disputed"; message: string; tx: TxResult; badIndex: number }
  | { step: "refunded"; message: string; tx: TxResult }
  | { step: "info"; message: string };

export interface PurchaseOptions {
  sellerUrl: string;
  listingId: bigint;
  client: KeyturnClient;
  /** Buy through an owner's spending mandate (agent mode). */
  mandateId?: bigint;
  /** Refuse anything priced above this, whatever the listing or offer says (token units). */
  maxPrice?: bigint;
  /** Confirm right after a clean check (pays the seller now). Default true. */
  autoConfirm?: boolean;
  /** How long to wait for the key before claiming the refund. Default: until the on-chain deadline. */
  revealTimeoutMs?: number;
  onStep?: (s: Step) => void;
}

export interface PurchaseResult {
  orderId: bigint;
  outcome: "confirmed" | "revealed" | "disputed" | "refunded";
  file?: Uint8Array;
  txs: TxResult[];
}

export class PurchaseError extends Error {}

const money = (v: bigint) => `${formatUnits(v, stablecoin.decimals)} ${stablecoin.symbol}`;

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(url, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new PurchaseError((body as any).error ?? `Seller service answered ${res.status}`);
      return body as T;
    } catch (e) {
      lastErr = e;
      if (e instanceof PurchaseError) throw e;
      await new Promise((r) => setTimeout(r, 700 * 2 ** i));
    }
  }
  throw new PurchaseError(`Could not reach the seller service at ${url}: ${explainError(lastErr)}`);
}

const trim = (u: string) => u.replace(/\/+$/, "");

export const fetchCatalog = (sellerUrl: string) => getJson<CatalogEntry[]>(`${trim(sellerUrl)}/listings`);

/** Fetches sample chunks and verifies each one against the on-chain fingerprint. */
export async function fetchSamples(sellerUrl: string, listingId: bigint, indices: number[], client: KeyturnClient) {
  const res = await getJson<SamplesResponse>(`${trim(sellerUrl)}/listings/${listingId}/samples${indices.length ? `?indices=${indices.join(",")}` : ""}`);
  const listing = await client.getListing(listingId);
  return res.samples.map((s) => ({
    ...s,
    verified: res.contentRoot.toLowerCase() === listing.contentRoot.toLowerCase() && verifySample(listing.contentRoot, res.chunkCount, s),
  }));
}

/**
 * Pre-payment checks. Returns the parsed offer and data, or throws with a plain-language reason.
 * Untrusted inputs: everything from the seller service. Trusted: the chain.
 */
export async function verifyPackage(pkg: OrderPackage, opts: { client: KeyturnClient; listingId: bigint; buyer: Address; maxPrice?: bigint }) {
  const offer: Offer = offerFromJson(pkg.offer);
  const listing = await opts.client.getListing(opts.listingId);
  const problems: string[] = [];
  if (!listing.active) problems.push("the listing is paused");
  if (offer.listingId !== opts.listingId) problems.push("the offer is for a different listing");
  if (offer.buyer.toLowerCase() !== opts.buyer.toLowerCase()) problems.push("the offer names a different buyer");
  if (offer.price !== listing.price) problems.push("the price differs from the on-chain listing");
  if (opts.maxPrice !== undefined && offer.price > opts.maxPrice) problems.push(`the price ${money(offer.price)} is above your limit ${money(opts.maxPrice)}`);
  if (offer.expiry * 1000n < BigInt(Date.now()) + 60_000n) problems.push("the offer expires too soon");
  if (offer.contentRoot.toLowerCase() !== listing.contentRoot.toLowerCase()) problems.push("the fingerprint differs from the on-chain listing");

  const signer = await recoverOfferSigner(offer, pkg.signature, chain.id, opts.client.address);
  if (signer.toLowerCase() !== listing.seller.toLowerCase()) problems.push("the offer is not signed by the listing's seller");

  const cipher = pkg.cipher.map(b64decode);
  const plainHashes = pkg.plainHashes;
  if (cipher.length !== offer.chunkCount || plainHashes.length !== offer.chunkCount) problems.push("the locked file has the wrong number of pieces");
  else {
    if (contentRootOf(plainHashes).toLowerCase() !== listing.contentRoot.toLowerCase()) problems.push("the piece list does not match the advertised fingerprint");
    if (orderRootOf(cipher, plainHashes).toLowerCase() !== offer.orderRoot.toLowerCase()) problems.push("the locked file does not match the signed offer");
    const total = cipher.reduce((n, c) => n + c.length, 0);
    if (BigInt(total) !== offer.fileLength) problems.push("the locked file has the wrong size");
  }
  if (problems.length) throw new PurchaseError(`Not paying: ${problems.join("; ")}.`);
  return { offer, cipher, plainHashes, listing };
}

/** Buy one listing: get offer → check → pay → ask for key → open and check → confirm, or dispute, or refund. */
export async function purchase(opts: PurchaseOptions): Promise<PurchaseResult> {
  const { client, listingId } = opts;
  const emit = opts.onStep ?? (() => {});
  const txs: TxResult[] = [];
  const buyer = client.me;
  const base = trim(opts.sellerUrl);

  // 1. Offer
  const pkg = await getJson<OrderPackage>(`${base}/orders`, {
    method: "POST",
    body: JSON.stringify({ listingId: listingId.toString(), buyer }),
  });
  emit({ step: "offer", message: `Seller sent a locked copy and a signed offer.` });

  // 2. Checks before money moves
  const { offer, cipher, plainHashes } = await verifyPackage(pkg, { client, listingId, buyer, maxPrice: opts.maxPrice });
  emit({ step: "checked", message: `Locked copy matches the fingerprint; offer signed by the seller; price ${money(offer.price)}.` });

  // 3. Pay
  let paid: TxResult;
  try {
    if (opts.mandateId !== undefined) {
      paid = await client.payFromMandate(opts.mandateId, offer, pkg.signature);
    } else {
      const approval = await client.approveIfNeeded(offer.price);
      if (approval) {
        txs.push(approval);
        emit({ step: "info", message: `Allowed the Keyturn contract to take exactly ${money(offer.price)}: ${approval.url}` });
      }
      paid = await client.pay(offer, pkg.signature);
    }
  } catch (e) {
    throw new PurchaseError(explainError(e));
  }
  txs.push(paid);
  const orderId = await findOrderId(client, paid);
  emit({ step: "paid", message: `Paid ${money(offer.price)} into the contract (not to the seller).`, tx: paid, orderId });

  // 4. Ask the seller to release the key, then watch the chain for it
  try {
    await getJson<RevealResponse>(`${base}/orders/${orderId}/reveal`, {
      method: "POST",
      body: JSON.stringify({ orderId: orderId.toString(), nonce: offer.nonce.toString() }),
    });
  } catch (e) {
    emit({ step: "info", message: `Seller service did not answer the key request (${explainError(e)}); watching the chain anyway.` });
  }
  const order0 = await client.getOrder(orderId);
  const untilDeadline = Number(order0.revealDeadline) * 1000 - Date.now() + 5000;
  const key = await client.waitFor(async () => {
    const o = await client.getOrder(orderId);
    return o.state === "Revealed" ? o.key : undefined;
  }, opts.revealTimeoutMs ?? Math.max(untilDeadline, 10_000));

  if (!key) {
    // 5a. No key: wait out the deadline and take the money back
    await client.waitFor(async () => (Date.now() / 1000 > Number(order0.revealDeadline) + 3 ? true : undefined), Math.max(untilDeadline, 0) + 15_000, 2000);
    const tx = await client.refundIfNoReveal(orderId);
    txs.push(tx);
    emit({ step: "refunded", message: `The seller never released the key. Refunded ${money(offer.price)}.`, tx });
    return { orderId, outcome: "refunded", txs };
  }
  emit({ step: "key", message: `Seller released the key on-chain.` });

  // 5b. Open and check every piece
  const check = checkDelivery(key, cipher, plainHashes);
  if (!check.ok) {
    const bad = check.badIndex!;
    const tx = await client.dispute(disputeArgs(orderId, bad, cipher, plainHashes));
    txs.push(tx);
    emit({
      step: "disputed",
      message: `Piece ${bad + 1} did not match the fingerprint. Proof sent: refunded ${money(offer.price)} plus the seller's deposit.`,
      tx,
      badIndex: bad,
    });
    return { orderId, outcome: "disputed", txs };
  }
  emit({ step: "opened", message: `File opened. All ${cipher.length} pieces match the fingerprint.` });

  if (opts.autoConfirm === false) return { orderId, outcome: "revealed", file: check.file, txs };
  const tx = await client.confirm(orderId);
  txs.push(tx);
  emit({ step: "confirmed", message: `Confirmed: the seller is paid and your receipt is recorded.`, tx });
  return { orderId, outcome: "confirmed", file: check.file, txs };
}

async function findOrderId(client: KeyturnClient, tx: TxResult): Promise<bigint> {
  const { decodeEventLog } = await import("viem");
  const { keyturnAbi } = await import("./abi.js");
  for (const log of tx.receipt.logs) {
    if (log.address.toLowerCase() !== client.address.toLowerCase()) continue;
    try {
      const ev = decodeEventLog({ abi: keyturnAbi, data: log.data, topics: log.topics });
      if (ev.eventName === "OrderPaid") return ev.args.orderId;
    } catch {}
  }
  throw new PurchaseError(`Payment went through but the order number could not be read: ${tx.url}`);
}

export type { Hex };
