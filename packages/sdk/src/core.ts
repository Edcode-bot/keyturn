/**
 * Keyturn core primitives — must match contracts/src/KeyturnLib.sol byte for byte.
 *
 *  keystream block j of chunk i = keccak256(key ‖ uint32(i) ‖ uint32(j))
 *  cipherChunk_i  = plainChunk_i XOR keystream_i
 *  content leaf   = keccak256(0x00 ‖ uint32(i) ‖ plainHash_i)
 *  order leaf     = keccak256(0x00 ‖ uint32(i) ‖ keccak256(cipherChunk_i) ‖ plainHash_i)
 *  inner node     = keccak256(0x01 ‖ left ‖ right), leaves padded with 0x00..00 to a power of two
 *
 * Browser-safe: depends on viem only.
 */
import { bytesToHex, encodeAbiParameters, encodePacked, hexToBytes, keccak256, type Hex } from "viem";

export const CHUNK_SIZE = 1024;
const ZERO32 = `0x${"00".repeat(32)}` as Hex;

// ───────────── chunks & cipher ─────────────

export function chunkFile(file: Uint8Array, size = CHUNK_SIZE): Uint8Array[] {
  if (file.length === 0) throw new Error("File is empty");
  const out: Uint8Array[] = [];
  for (let start = 0; start < file.length; start += size) out.push(file.slice(start, start + size));
  return out;
}

export function keystreamBlock(key: Hex, index: number, block: number): Uint8Array {
  return hexToBytes(keccak256(encodePacked(["bytes32", "uint32", "uint32"], [key, index, block])));
}

/** Encrypts or decrypts (XOR is symmetric) chunk number `index`. */
export function crypt(data: Uint8Array, key: Hex, index: number): Uint8Array {
  const out = new Uint8Array(data.length);
  for (let j = 0; j * 32 < data.length; j++) {
    const ks = keystreamBlock(key, index, j);
    for (let b = 0; b < 32 && j * 32 + b < data.length; b++) out[j * 32 + b] = data[j * 32 + b] ^ ks[b];
  }
  return out;
}

export const hashBytes = (b: Uint8Array): Hex => keccak256(b);

// ───────────── Merkle ─────────────

export const contentLeaf = (index: number, plainHash: Hex): Hex =>
  keccak256(encodePacked(["bytes1", "uint32", "bytes32"], ["0x00", index, plainHash]));

export const orderLeaf = (index: number, cipherHash: Hex, plainHash: Hex): Hex =>
  keccak256(encodePacked(["bytes1", "uint32", "bytes32", "bytes32"], ["0x00", index, cipherHash, plainHash]));

export const merkleNode = (left: Hex, right: Hex): Hex =>
  keccak256(encodePacked(["bytes1", "bytes32", "bytes32"], ["0x01", left, right]));

export function treeDepth(count: number): number {
  let d = 0;
  while (1 << d < count) d++;
  return d;
}

function padded(leaves: Hex[]): Hex[] {
  const n = 1 << treeDepth(leaves.length);
  return [...leaves, ...Array<Hex>(n - leaves.length).fill(ZERO32)];
}

function levels(leaves: Hex[]): Hex[][] {
  const out = [padded(leaves)];
  while (out[out.length - 1].length > 1) {
    const prev = out[out.length - 1];
    const next: Hex[] = [];
    for (let i = 0; i < prev.length; i += 2) next.push(merkleNode(prev[i], prev[i + 1]));
    out.push(next);
  }
  return out;
}

export function merkleRoot(leaves: Hex[]): Hex {
  if (leaves.length === 0) throw new Error("No leaves");
  const lv = levels(leaves);
  return lv[lv.length - 1][0];
}

/** Bottom-up sibling list for `index`. */
export function merkleProof(leaves: Hex[], index: number): Hex[] {
  const lv = levels(leaves);
  const proof: Hex[] = [];
  let i = index;
  for (let k = 0; k < lv.length - 1; k++) {
    proof.push(lv[k][i ^ 1]);
    i >>= 1;
  }
  return proof;
}

export function verifyMerkleProof(root: Hex, leaf: Hex, index: number, count: number, proof: Hex[]): boolean {
  if (index < 0 || index >= count || proof.length !== treeDepth(count)) return false;
  let h = leaf;
  for (let k = 0; k < proof.length; k++) h = ((index >> k) & 1) === 0 ? merkleNode(h, proof[k]) : merkleNode(proof[k], h);
  return h.toLowerCase() === root.toLowerCase();
}

// ───────────── fingerprint (public, per file) ─────────────

export interface Fingerprint {
  chunkSize: number;
  chunkCount: number;
  fileLength: number;
  plainHashes: Hex[];
  contentRoot: Hex;
}

export function fingerprint(file: Uint8Array, chunkSize = CHUNK_SIZE): Fingerprint {
  const chunks = chunkFile(file, chunkSize);
  const plainHashes = chunks.map(hashBytes);
  return {
    chunkSize,
    chunkCount: chunks.length,
    fileLength: file.length,
    plainHashes,
    contentRoot: merkleRoot(plainHashes.map((h, i) => contentLeaf(i, h))),
  };
}

/** Recomputes the content root from a list of chunk hashes (buyer-side check). */
export const contentRootOf = (plainHashes: Hex[]): Hex => merkleRoot(plainHashes.map((h, i) => contentLeaf(i, h)));

// ───────────── per-order lock ─────────────

/** Per-order key derived from the seller's secret, so a seller service needs no database. */
export const deriveOrderKey = (sellerSecret: Hex, nonce: bigint): Hex =>
  keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [sellerSecret, nonce]));

export const keyCommitOf = (key: Hex): Hex => keccak256(key);

export interface LockedOrder extends Fingerprint {
  cipher: Uint8Array[];
  orderRoot: Hex;
  keyCommit: Hex;
}

/**
 * Locks `file` with `key` for one order.
 * @param cheatChunk demo/testing only: encrypt zeros instead of this chunk while still claiming the real hash.
 */
export function lockForOrder(file: Uint8Array, key: Hex, opts: { chunkSize?: number; cheatChunk?: number } = {}): LockedOrder {
  const fp = fingerprint(file, opts.chunkSize ?? CHUNK_SIZE);
  const chunks = chunkFile(file, fp.chunkSize);
  const cipher = chunks.map((c, i) => crypt(i === opts.cheatChunk ? new Uint8Array(c.length) : c, key, i));
  const orderRoot = merkleRoot(cipher.map((c, i) => orderLeaf(i, hashBytes(c), fp.plainHashes[i])));
  return { ...fp, cipher, orderRoot, keyCommit: keyCommitOf(key) };
}

export const orderRootOf = (cipher: Uint8Array[], plainHashes: Hex[]): Hex =>
  merkleRoot(cipher.map((c, i) => orderLeaf(i, hashBytes(c), plainHashes[i])));

// ───────────── buyer: open & check ─────────────

export interface DeliveryCheck {
  ok: boolean;
  badIndex?: number;
  file?: Uint8Array;
}

/** Decrypts every chunk and compares it to the advertised fingerprint. */
export function checkDelivery(key: Hex, cipher: Uint8Array[], plainHashes: Hex[]): DeliveryCheck {
  const plain: Uint8Array[] = [];
  for (let i = 0; i < cipher.length; i++) {
    const p = crypt(cipher[i], key, i);
    if (hashBytes(p).toLowerCase() !== plainHashes[i].toLowerCase()) return { ok: false, badIndex: i };
    plain.push(p);
  }
  const file = new Uint8Array(plain.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of plain) {
    file.set(p, off);
    off += p.length;
  }
  return { ok: true, file };
}

/** Arguments for Keyturn.dispute(orderId, index, cipherChunk, plainHash, proof). */
export function disputeArgs(orderId: bigint, index: number, cipher: Uint8Array[], plainHashes: Hex[]) {
  const leaves = cipher.map((c, i) => orderLeaf(i, hashBytes(c), plainHashes[i]));
  return [orderId, index, bytesToHex(cipher[index]), plainHashes[index], merkleProof(leaves, index)] as const;
}

// ───────────── samples ─────────────

export interface Sample {
  index: number;
  chunk: Hex;
  proof: Hex[];
}

export function makeSample(file: Uint8Array, index: number, chunkSize = CHUNK_SIZE): Sample {
  const chunks = chunkFile(file, chunkSize);
  const leaves = chunks.map((c, i) => contentLeaf(i, hashBytes(c)));
  return { index, chunk: bytesToHex(chunks[index]), proof: merkleProof(leaves, index) };
}

/** True if the sample chunk is provably part of the file with this fingerprint. */
export function verifySample(contentRoot: Hex, chunkCount: number, s: Sample): boolean {
  const leaf = contentLeaf(s.index, keccak256(s.chunk));
  return verifyMerkleProof(contentRoot, leaf, s.index, chunkCount, s.proof);
}
