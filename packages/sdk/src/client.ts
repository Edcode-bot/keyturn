import {
  createPublicClient,
  createWalletClient,
  http,
  type Account,
  type Address,
  type Hash,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
  type WalletClient,
} from "viem";
import { chain, stablecoin, keyturnAddress, receiptAddress, MAX_LOG_RANGE, deployBlock, txUrl } from "@keyturn/config";
import { erc20Abi, keyturnAbi, receiptAbi } from "./abi";
import type { Offer } from "./offer";

export const OrderState = ["None", "Paid", "Revealed", "Completed", "Refunded", "Slashed"] as const;
export type OrderStateName = (typeof OrderState)[number];

export interface ListingInfo {
  listingId: bigint;
  seller: Address;
  contentRoot: Hex;
  price: bigint;
  bond: bigint;
  active: boolean;
  metadataURI: string;
}

export interface OrderInfo {
  orderId: bigint;
  listingId: bigint;
  buyer: Address;
  seller: Address;
  price: bigint;
  bond: bigint;
  contentRoot: Hex;
  orderRoot: Hex;
  keyCommit: Hex;
  key: Hex;
  chunkCount: number;
  revealDeadline: bigint;
  disputeDeadline: bigint;
  mandateId: bigint;
  state: OrderStateName;
  rated: boolean;
}

export interface TxResult {
  label: string;
  hash: Hash;
  url: string;
  receipt: TransactionReceipt;
}

/** Plain-language messages for contract errors, shown to people and agents. */
export const friendlyErrors: Record<string, string> = {
  InsufficientBond: "The seller's deposit is too low to take another order right now.",
  OfferExpired: "This offer has expired. Ask the seller for a new one.",
  NonceUsed: "This offer was already used. Ask the seller for a new one.",
  BadSignature: "The offer was not signed by the seller of this listing.",
  OfferMismatch: "The offer does not match the listing (price or fingerprint changed).",
  ListingInactive: "This listing is paused by the seller.",
  NotBuyer: "This offer was made for a different buyer.",
  OverPerOrderLimit: "Blocked: this purchase is above the per-order limit set by the owner.",
  OverDailyCap: "Blocked: this purchase would go over today's spending cap.",
  MandateInactive: "Blocked: the agent's spending permission has expired or was cancelled.",
  SellerNotAllowed: "Blocked: the owner has not allowed purchases from this seller.",
  InsufficientBalance: "Not enough funds in the owner's Keyturn balance.",
  TooEarly: "Too early for this step; wait for the timer to run out.",
  TooLate: "The time window for this step has closed.",
  WrongKey: "That key does not match the one the seller committed to.",
  NotMisbehaviour: "That piece is correct, so there is nothing to dispute.",
  BadProof: "The proof does not match this order.",
  WrongState: "This order is not at the right step for that action.",
  NotAuthorized: "Only the buyer (or the agent's owner) can do this.",
};

export function explainError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  for (const [name, text] of Object.entries(friendlyErrors)) if (msg.includes(name)) return text;
  if (/insufficient funds/i.test(msg)) return "Not enough tQDAY in the wallet to pay the network fee.";
  if (/ERC20InsufficientAllowance|transfer amount exceeds|exceeds balance/i.test(msg)) return "Not enough tUSD8 (or approval) to pay.";
  return msg.split("\n")[0];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Retries transient RPC failures (network blips, rate limits) with backoff. */
export async function withRetry<T>(fn: () => Promise<T>, tries = 4): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      const m = e instanceof Error ? e.message : String(e);
      if (/revert|execution reverted|InvalidParams|denied|rejected/i.test(m)) throw e; // not transient
      await sleep(800 * 2 ** i);
    }
  }
  throw last;
}

export interface KeyturnClientOptions {
  rpcUrl?: string;
  account?: Account;
  address?: Address;
  publicClient?: PublicClient;
  walletClient?: WalletClient;
}

export class KeyturnClient {
  readonly publicClient: PublicClient;
  readonly walletClient?: WalletClient;
  readonly address: Address;
  readonly account?: Account;

  constructor(opts: KeyturnClientOptions = {}) {
    const transport = http(opts.rpcUrl ?? chain.rpcUrls.default.http[0], { retryCount: 3, timeout: 20_000 });
    this.publicClient = opts.publicClient ?? (createPublicClient({ chain, transport }) as PublicClient);
    this.account = opts.account ?? opts.walletClient?.account;
    this.walletClient =
      opts.walletClient ?? (opts.account ? createWalletClient({ chain, transport, account: opts.account }) : undefined);
    this.address = opts.address ?? keyturnAddress;
  }

  get me(): Address {
    if (!this.account) throw new Error("No wallet connected");
    return this.account.address;
  }

  // ───────────── reads ─────────────

  async getListing(listingId: bigint): Promise<ListingInfo> {
    const l = await withRetry(() =>
      this.publicClient.readContract({ address: this.address, abi: keyturnAbi, functionName: "getListing", args: [listingId] }),
    );
    return { listingId, ...l };
  }

  async getOrder(orderId: bigint): Promise<OrderInfo> {
    const o = await withRetry(() =>
      this.publicClient.readContract({ address: this.address, abi: keyturnAbi, functionName: "getOrder", args: [orderId] }),
    );
    return { orderId, ...o, state: OrderState[o.state] };
  }

  async getMandate(mandateId: bigint) {
    return withRetry(() =>
      this.publicClient.readContract({ address: this.address, abi: keyturnAbi, functionName: "getMandate", args: [mandateId] }),
    );
  }

  async listingCount(): Promise<bigint> {
    return this.publicClient.readContract({ address: this.address, abi: keyturnAbi, functionName: "listingCount" });
  }

  /** Every listing on the contract, in one multicall. */
  async allListings(): Promise<ListingInfo[]> {
    const n = Number(await withRetry(() => this.listingCount()));
    if (n === 0) return [];
    const ids = Array.from({ length: n }, (_, i) => BigInt(i + 1));
    const res = await withRetry(() =>
      this.publicClient.multicall({
        allowFailure: false,
        contracts: ids.map((id) => ({ address: this.address, abi: keyturnAbi, functionName: "getListing", args: [id] }) as const),
      }),
    );
    return res.map((l, i) => ({ listingId: ids[i], ...(l as Omit<ListingInfo, "listingId">) }));
  }

  /** Every spending mandate on the contract (small numbers; filter by owner or agent in the caller). */
  async allMandates() {
    const n = Number(
      await withRetry(() => this.publicClient.readContract({ address: this.address, abi: keyturnAbi, functionName: "mandateCount" })),
    );
    if (n === 0) return [];
    const ids = Array.from({ length: n }, (_, i) => BigInt(i + 1));
    const res = await withRetry(() =>
      this.publicClient.multicall({
        allowFailure: false,
        contracts: ids.map((id) => ({ address: this.address, abi: keyturnAbi, functionName: "getMandate", args: [id] }) as const),
      }),
    );
    return res.map((m, i) => ({ mandateId: ids[i], ...(m as Awaited<ReturnType<KeyturnClient["getMandate"]>>) }));
  }

  /** The contract's fixed rules: time windows in seconds and the fee in basis points. */
  async rules(): Promise<{ revealWindow: number; disputeWindow: number; bondCooldown: number; feeBps: number }> {
    const names = ["revealWindow", "disputeWindow", "bondCooldown", "feeBps"] as const;
    const res = await withRetry(() =>
      this.publicClient.multicall({
        allowFailure: false,
        contracts: names.map((functionName) => ({ address: this.address, abi: keyturnAbi, functionName }) as const),
      }),
    );
    const [revealWindow, disputeWindow, bondCooldown, feeBps] = res.map(Number);
    return { revealWindow, disputeWindow, bondCooldown, feeBps };
  }

  async freeBond(seller: Address): Promise<bigint> {
    return this.publicClient.readContract({ address: this.address, abi: keyturnAbi, functionName: "freeBond", args: [seller] });
  }

  async tokenBalance(who: Address): Promise<bigint> {
    return this.publicClient.readContract({ address: stablecoin.address, abi: erc20Abi, functionName: "balanceOf", args: [who] });
  }

  async keyturnBalance(who: Address): Promise<bigint> {
    return this.publicClient.readContract({ address: this.address, abi: keyturnAbi, functionName: "balances", args: [who] });
  }

  async hasReceipt(holder: Address, contentRoot: Hex): Promise<boolean> {
    return this.publicClient.readContract({ address: receiptAddress, abi: receiptAbi, functionName: "holds", args: [holder, contentRoot] });
  }

  /** Reads contract events in 1,000-block windows (Aevum's eth_getLogs limit). */
  async getEvents(fromBlock: bigint = deployBlock, toBlock?: bigint) {
    const end = toBlock ?? (await this.publicClient.getBlockNumber());
    const windows: [bigint, bigint][] = [];
    for (let start = fromBlock; start <= end; start += MAX_LOG_RANGE) {
      windows.push([start, start + MAX_LOG_RANGE - 1n > end ? end : start + MAX_LOG_RANGE - 1n]);
    }
    const results: Awaited<ReturnType<typeof this.fetchWindow>>[] = new Array(windows.length);
    let next = 0;
    const worker = async () => {
      while (next < windows.length) {
        const i = next++;
        results[i] = await this.fetchWindow(windows[i][0], windows[i][1]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(8, windows.length) }, worker)); // 8 windows in parallel
    return results.flat();
  }

  private fetchWindow(fromBlock: bigint, toBlock: bigint) {
    return withRetry(() => this.publicClient.getContractEvents({ address: this.address, abi: keyturnAbi, fromBlock, toBlock }));
  }

  /** Polls until `check` returns a value or the deadline passes (no WebSocket on Aevum). */
  async waitFor<T>(check: () => Promise<T | undefined>, timeoutMs: number, everyMs = 3000): Promise<T | undefined> {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      const v = await check().catch(() => undefined);
      if (v !== undefined) return v;
      await sleep(everyMs);
    }
    return undefined;
  }

  // ───────────── writes (legacy transactions, as Aevum prefers) ─────────────

  private async write(label: string, functionName: string, args: readonly unknown[], address = this.address, abi: any = keyturnAbi): Promise<TxResult> {
    if (!this.walletClient || !this.account) throw new Error("No wallet connected");
    // Simulate first so failures come back as readable contract errors, before any gas is spent.
    const { request } = await this.publicClient.simulateContract({
      address,
      abi,
      functionName,
      args,
      account: this.account,
    } as any);
    // Explicit gasPrice makes every wallet (local key or browser wallet) send a legacy transaction.
    const gasPrice = await withRetry(() => this.publicClient.getGasPrice());
    const hash = await this.walletClient.writeContract({ ...(request as any), type: "legacy", gasPrice });
    const receipt = await withRetry(() =>
      this.publicClient.waitForTransactionReceipt({ hash, timeout: 90_000, pollingInterval: 1500 }),
    );
    if (receipt.status !== "success") throw new Error(`${label} failed on-chain: ${txUrl(hash)}`);
    return { label, hash, url: txUrl(hash), receipt };
  }

  async approveIfNeeded(amount: bigint): Promise<TxResult | undefined> {
    const allowance = await this.publicClient.readContract({
      address: stablecoin.address,
      abi: erc20Abi,
      functionName: "allowance",
      args: [this.me, this.address],
    });
    if (allowance >= amount) return undefined;
    return this.write("approve", "approve", [this.address, amount], stablecoin.address, erc20Abi);
  }

  pay(offer: Offer, signature: Hex) {
    return this.write("pay", "pay", [offer, signature]);
  }
  payFromMandate(mandateId: bigint, offer: Offer, signature: Hex) {
    return this.write("payFromMandate", "payFromMandate", [mandateId, offer, signature]);
  }
  revealKey(orderId: bigint, key: Hex) {
    return this.write("revealKey", "revealKey", [orderId, key]);
  }
  confirm(orderId: bigint) {
    return this.write("confirm", "confirm", [orderId]);
  }
  finalize(orderId: bigint) {
    return this.write("finalize", "finalize", [orderId]);
  }
  refundIfNoReveal(orderId: bigint) {
    return this.write("refundIfNoReveal", "refundIfNoReveal", [orderId]);
  }
  dispute(args: readonly [bigint, number, Hex, Hex, readonly Hex[]]) {
    return this.write("dispute", "dispute", args);
  }
  rate(orderId: bigint, score: number) {
    return this.write("rate", "rate", [orderId, score]);
  }
  createListing(contentRoot: Hex, price: bigint, bond: bigint, metadataURI: string) {
    return this.write("createListing", "createListing", [contentRoot, price, bond, metadataURI]);
  }
  depositBond(amount: bigint) {
    return this.write("depositBond", "depositBond", [amount]);
  }
  deposit(amount: bigint) {
    return this.write("deposit", "deposit", [amount]);
  }
  withdraw(amount: bigint) {
    return this.write("withdraw", "withdraw", [amount]);
  }
  createMandate(agent: Address, maxPerOrder: bigint, dailyCap: bigint, expiry: bigint, allowedSellers: Address[] = []) {
    return this.write("createMandate", "createMandate", [agent, maxPerOrder, dailyCap, expiry, allowedSellers]);
  }
  revokeMandate(mandateId: bigint) {
    return this.write("revokeMandate", "revokeMandate", [mandateId]);
  }
}
