/**
 * The buyer's side of a Keyturn purchase. Used by the CLI agent, the website and the MCP server.
 * Every safety check runs here, automatically — never rely on a person checking by hand.
 *
 * The flow is split so an interrupted purchase can be resumed (e.g. a browser tab that was closed):
 *   requestOrder → verifyPackage → payForOrder → settleOrder
 * `purchase()` runs all four.
 */
import { decodeEventLog, formatUnits, type Address, type Hex } from "viem";
import { chain, stablecoin } from "@keyturn/config";
import { keyturnAbi } from "./abi";
import { checkDelivery, contentRootOf, disputeArgs, orderRootOf, verifySample } from "./core";
import { offerFromJson, recoverOfferSigner, type Offer } from "./offer";
import { b64decode, type CatalogEntry, type OrderPackage, type RevealResponse, type SamplesResponse } from "./protocol";
import { explainError, type KeyturnClient, type ListingInfo, type TxResult } from "./client";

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
  /** Called with the verified package before any money moves: persist it so the order can be resumed. */
  onPackage?: (pkg: OrderPackage, offer: Offer) => void | Promise<void>;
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

/** Fetches a listing's free sample pieces and verifies each one against the on-chain fingerprint. */
export async function fetchSamples(sellerUrl: string, listingId: bigint, indices: number[], client: KeyturnClient) {
  const res = await getJson<SamplesResponse>(
    `${trim(sellerUrl)}/listings/${listingId}/samples${indices.length ? `?indices=${indices.join(",")}` : ""}`,
  );
  const listing = await client.getListing(listingId);
  return res.samples.map((s) => ({
    ...s,
    verified: res.contentRoot.toLowerCase() === listing.contentRoot.toLowerCase() && verifySample(listing.contentRoot, res.chunkCount, s),
  }));
}

/** Step 1: ask the seller for a locked copy and a signed offer made for this buyer. */
export const requestOrder = (sellerUrl: string, listingId: bigint, buyer: Address) =>
  getJson<OrderPackage>(`${trim(sellerUrl)}/orders`, { method: "POST", body: JSON.stringify({ listingId: listingId.toString(), buyer }) });

/**
 * Step 2: checks before paying. Returns the parsed offer and data, or throws with a plain-language reason.
 * Untrusted input: everything from the seller service. Trusted: the chain.
 */
export async function verifyPackage(
  pkg: OrderPackage,
  opts: { client: KeyturnClient; listingId: bigint; buyer: Address; maxPrice?: bigint; listing?: ListingInfo },
) {
  const offer: Offer = offerFromJson(pkg.offer);
  const listing = opts.listing ?? (await opts.client.getListing(opts.listingId));
  const problems: string[] = [];
  if (!listing.active) problems.push("the listing is paused");
  if (offer.listingId !== opts.listingId) problems.push("the offer is for a different listing");
  if (offer.buyer.toLowerCase() !== opts.buyer.toLowerCase()) problems.push("the offer names a different buyer");
  if (offer.price !== listing.price) problems.push("the price differs from the on-chain listing");
  if (opts.maxPrice !== undefined && offer.price > opts.maxPrice) problems.push(`the price ${money(offer.price)} is above your limit ${money(opts.maxPrice)}`);
  if (offer.expiry * 1000n < BigInt(Date.now()) + 60_000n) problems.push("the offer expires too soon");
  if (offer.contentRoot.toLowerCase() !== listing.contentRoot.toLowerCase()) problems.push("the fingerprint differs from the on-chain listing");

  const signer = await recoverOfferSigner(offer, pkg.signature, chain.id, opts.client.address).catch(() => undefined);
  if (!signer || signer.toLowerCase() !== listing.seller.toLowerCase()) problems.push("the offer is not signed by the listing's seller");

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

/** Step 3: move the money into the contract. */
export async function payForOrder(opts: { client: KeyturnClient; offer: Offer; signature: Hex; mandateId?: bigint; onStep?: (s: Step) => void }) {
  const { client, offer } = opts;
  const txs: TxResult[] = [];
  let paid: TxResult;
  try {
    if (opts.mandateId !== undefined) {
      paid = await client.payFromMandate(opts.mandateId, offer, opts.signature);
    } else {
      const approval = await client.approveIfNeeded(offer.price);
      if (approval) {
        txs.push(approval);
        opts.onStep?.({ step: "info", message: `Allowed the Keyturn contract to take exactly ${money(offer.price)}: ${approval.url}` });
      }
      paid = await client.pay(offer, opts.signature);
    }
  } catch (e) {
    throw new PurchaseError(explainError(e));
  }
  txs.push(paid);
  const orderId = orderIdFromReceipt(client, paid);
  opts.onStep?.({ step: "paid", message: `Paid ${money(offer.price)} into the contract (not to the seller).`, tx: paid, orderId });
  return { orderId, paid, txs };
}

export interface SettleOptions {
  client: KeyturnClient;
  sellerUrl?: string;
  orderId: bigint;
  nonce: bigint;
  cipher: Uint8Array[];
  plainHashes: Hex[];
  autoConfirm?: boolean;
  revealTimeoutMs?: number;
  onStep?: (s: Step) => void;
}

/**
 * Step 4: get the key released, open and check every piece, then confirm — or dispute — or refund.
 * Safe to call again at any time: it picks up from the order's on-chain state.
 */
export async function settleOrder(opts: SettleOptions): Promise<PurchaseResult> {
  const { client, orderId, cipher, plainHashes } = opts;
  const emit = opts.onStep ?? (() => {});
  const txs: TxResult[] = [];
  let order = await client.getOrder(orderId);
  const price = order.price;

  if (order.state === "Completed") return { orderId, outcome: "confirmed", file: checkDelivery(order.key, cipher, plainHashes).file, txs };
  if (order.state === "Slashed") return { orderId, outcome: "disputed", txs };
  if (order.state === "Refunded") return { orderId, outcome: "refunded", txs };

  if (order.state === "Paid") {
    if (opts.sellerUrl) {
      try {
        await getJson<RevealResponse>(`${trim(opts.sellerUrl)}/orders/${orderId}/reveal`, {
          method: "POST",
          body: JSON.stringify({ orderId: orderId.toString(), nonce: opts.nonce.toString() }),
        });
      } catch (e) {
        emit({ step: "info", message: `The seller service did not answer the key request (${explainError(e)}). Watching the chain anyway.` });
      }
    }
    const deadlineMs = Number(order.revealDeadline) * 1000;
    const revealed = await client.waitFor(
      async () => {
        const o = await client.getOrder(orderId);
        return o.state === "Revealed" ? o : undefined;
      },
      opts.revealTimeoutMs ?? Math.max(deadlineMs - Date.now() + 5000, 10_000),
    );
    if (!revealed) {
      // No key: wait out the deadline and take the money back.
      await client.waitFor(async () => (Date.now() > deadlineMs + 4000 ? true : undefined), Math.max(deadlineMs - Date.now(), 0) + 20_000, 2000);
      const tx = await client.refundIfNoReveal(orderId);
      txs.push(tx);
      emit({ step: "refunded", message: `The seller never released the key. Refunded ${money(price)}.`, tx });
      return { orderId, outcome: "refunded", txs };
    }
    order = revealed;
  }
  emit({ step: "key", message: `The seller released the key on-chain.` });

  const check = checkDelivery(order.key, cipher, plainHashes);
  if (!check.ok) {
    const bad = check.badIndex!;
    let tx: TxResult;
    try {
      tx = await client.dispute(disputeArgs(orderId, bad, cipher, plainHashes));
    } catch (e) {
      throw new PurchaseError(`Piece ${bad + 1} is fake, but the proof could not be sent: ${explainError(e)}`);
    }
    txs.push(tx);
    emit({
      step: "disputed",
      message: `Piece ${bad + 1} did not match the fingerprint. Proof sent: refunded ${money(price)} plus the seller's deposit of ${money(order.bond)}.`,
      tx,
      badIndex: bad,
    });
    return { orderId, outcome: "disputed", txs };
  }
  emit({ step: "opened", message: `File opened. All ${cipher.length} pieces match the fingerprint.` });

  if (opts.autoConfirm === false) return { orderId, outcome: "revealed", file: check.file, txs };
  try {
    const tx = await client.confirm(orderId);
    txs.push(tx);
    emit({ step: "confirmed", message: `Confirmed: the seller is paid and your receipt is recorded.`, tx });
    return { orderId, outcome: "confirmed", file: check.file, txs };
  } catch (e) {
    // The file is fine and already ours; payment releases by itself after the checking window.
    emit({ step: "info", message: `Could not confirm early (${explainError(e)}). The seller is paid automatically after the checking window.` });
    return { orderId, outcome: "revealed", file: check.file, txs };
  }
}

/** Buy one listing: get offer → check → pay → ask for key → open and check → confirm, or dispute, or refund. */
export async function purchase(opts: PurchaseOptions): Promise<PurchaseResult> {
  const { client, listingId } = opts;
  const emit = opts.onStep ?? (() => {});
  const buyer = client.me;

  const pkg = await requestOrder(opts.sellerUrl, listingId, buyer);
  emit({ step: "offer", message: `Seller sent a locked copy and a signed offer.` });

  const { offer, cipher, plainHashes } = await verifyPackage(pkg, { client, listingId, buyer, maxPrice: opts.maxPrice });
  emit({ step: "checked", message: `Locked copy matches the fingerprint; offer signed by the seller; price ${money(offer.price)}.` });
  await opts.onPackage?.(pkg, offer);

  const { orderId, txs } = await payForOrder({ client, offer, signature: pkg.signature, mandateId: opts.mandateId, onStep: emit });
  const settled = await settleOrder({
    client,
    sellerUrl: opts.sellerUrl,
    orderId,
    nonce: offer.nonce,
    cipher,
    plainHashes,
    autoConfirm: opts.autoConfirm,
    revealTimeoutMs: opts.revealTimeoutMs,
    onStep: emit,
  });
  return { ...settled, txs: [...txs, ...settled.txs] };
}

export function orderIdFromReceipt(client: KeyturnClient, tx: TxResult): bigint {
  for (const log of tx.receipt.logs) {
    if (log.address.toLowerCase() !== client.address.toLowerCase()) continue;
    try {
      const ev = decodeEventLog({ abi: keyturnAbi, data: log.data, topics: log.topics });
      if (ev.eventName === "OrderPaid") return ev.args.orderId;
    } catch {}
  }
  throw new PurchaseError(`Payment went through but the order number could not be read: ${tx.url}`);
}
