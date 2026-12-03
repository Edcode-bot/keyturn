"use client";

/**
 * Listings live on the contract. Each listing's metadataURI points at its seller's service, which
 * supplies the title, description and the locked copies. Titles and descriptions are untrusted text;
 * the fingerprint, price, seller and deposit always come from the chain.
 */
import type { CatalogEntry, KeyturnClient, ListingInfo } from "@keyturn/sdk";
import { clean } from "./format";

export interface ShopListing {
  chain: ListingInfo;
  /** Present only when the seller service answered and its fingerprint matches the chain. */
  meta?: CatalogEntry;
  sellerUrl?: string;
}

async function catalog(url: string, timeoutMs = 6000): Promise<CatalogEntry[]> {
  try {
    const res = await fetch(`${url.replace(/\/+$/, "")}/listings`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return [];
    const j = await res.json();
    return Array.isArray(j) ? j : [];
  } catch {
    return [];
  }
}

let cache: { at: number; items: ShopListing[] } | undefined;

export async function loadListings(read: KeyturnClient, force = false): Promise<ShopListing[]> {
  if (!force && cache && Date.now() - cache.at < 20_000) return cache.items;
  const house = `${window.location.origin}/api/seller`;
  const [chain, houseCatalog] = await Promise.all([read.allListings(), catalog(house, 20_000)]);

  const others = [...new Set(chain.map((l) => l.metadataURI).filter((u) => /^https?:\/\//i.test(u) && !u.startsWith(house)))].slice(0, 20);
  const fetched = new Map<string, CatalogEntry[]>();
  await Promise.all(others.map(async (u) => fetched.set(u, await catalog(u))));

  const match = (entries: CatalogEntry[] | undefined, l: ListingInfo) =>
    entries?.find((e) => String(e.listingId) === l.listingId.toString() && String(e.contentRoot).toLowerCase() === l.contentRoot.toLowerCase());

  const items = chain
    .filter((l) => l.active)
    .map((l): ShopListing => {
      const own = match(houseCatalog, l);
      const ext = own ? undefined : match(fetched.get(l.metadataURI), l);
      const meta = own ?? ext;
      return {
        chain: l,
        sellerUrl: own ? house : ext ? l.metadataURI : undefined,
        meta: meta && { ...meta, title: clean(meta.title, 80), description: clean(meta.description, 400), filename: clean(meta.filename, 80) },
      };
    });
  cache = { at: Date.now(), items };
  return items;
}

export async function loadListing(read: KeyturnClient, id: bigint): Promise<ShopListing | undefined> {
  return (await loadListings(read)).find((l) => l.chain.listingId === id);
}
