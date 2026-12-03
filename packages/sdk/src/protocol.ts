/** JSON shapes exchanged between a seller service and buyers (people, CLI agents, AI assistants). */
import type { Address, Hex } from "viem";
import type { OfferJson } from "./offer.js";
import type { Sample } from "./core.js";

export interface CatalogEntry {
  listingId: string;
  title: string;
  description: string;
  filename: string;
  mime: string;
  contentRoot: Hex;
  chunkCount: number;
  chunkSize: number;
  fileLength: number;
  price: string; // token units (6 decimals)
  bond: string;
  seller: Address;
  maxSamples: number;
  /** The fixed pieces given away free (0-based). */
  sampleIndices: number[];
}

export interface SamplesResponse {
  listingId: string;
  contentRoot: Hex;
  chunkCount: number;
  samples: Sample[];
}

export interface OrderRequest {
  listingId: string;
  buyer: Address;
}

/** Everything a buyer needs to check BEFORE paying. */
export interface OrderPackage {
  offer: OfferJson;
  signature: Hex;
  plainHashes: Hex[];
  cipher: string[]; // base64, one entry per chunk
}

export interface RevealRequest {
  orderId: string;
  nonce: string;
}

export interface RevealResponse {
  orderId: string;
  status: "revealed" | "already-revealed";
  tx?: string;
}

export const b64encode = (b: Uint8Array): string => {
  let s = "";
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s);
};

export const b64decode = (s: string): Uint8Array => {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
