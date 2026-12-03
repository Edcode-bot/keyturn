"use client";

/**
 * Purchases made in this browser. The locked copy must survive a closed tab: without it the buyer could
 * not check the file (or prove a fake) once the key appears. Kept in localStorage; large files fall back
 * to memory with a warning.
 */
import type { Address } from "viem";
import type { OrderPackage } from "@keyturn/sdk";

export interface SavedOrder {
  nonce: string;
  orderId?: string;
  listingId: string;
  title: string;
  filename: string;
  mime: string;
  sellerUrl: string;
  buyer: Address;
  price: string;
  pkg: OrderPackage;
  createdAt: number;
  /** label -> transaction hash, for steps this browser sent */
  txs: Record<string, string>;
}

const KEY = "keyturn:orders:v1";
const memory = new Map<string, SavedOrder>();

function load(): SavedOrder[] {
  if (typeof window === "undefined") return [];
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "[]") as SavedOrder[];
    const nonces = new Set(saved.map((o) => o.nonce));
    return [...saved, ...[...memory.values()].filter((o) => !nonces.has(o.nonce))];
  } catch {
    return [...memory.values()];
  }
}

/** Returns false if the order could only be kept in memory (it will be lost if the tab closes). */
function persist(orders: SavedOrder[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(orders));
    return true;
  } catch {
    return false;
  }
}

export function saveOrder(order: SavedOrder): boolean {
  memory.set(order.nonce, order);
  const rest = load().filter((o) => o.nonce !== order.nonce);
  return persist([...rest, order]);
}

export function updateOrder(nonce: string, patch: Partial<SavedOrder>): SavedOrder | undefined {
  const all = load();
  const cur = all.find((o) => o.nonce === nonce);
  if (!cur) return undefined;
  const next = { ...cur, ...patch, txs: { ...cur.txs, ...(patch.txs ?? {}) } };
  memory.set(nonce, next);
  persist(all.map((o) => (o.nonce === nonce ? next : o)));
  return next;
}

export const findOrder = (orderId: string): SavedOrder | undefined => load().find((o) => o.orderId === orderId);

export const myOrders = (): SavedOrder[] =>
  load()
    .filter((o) => o.orderId)
    .sort((a, b) => b.createdAt - a.createdAt);
