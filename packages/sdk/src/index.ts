// Keyturn SDK — built in Stage 4.
// Planned modules: chunk (1024-byte chunks), cipher (keccak keystream XOR), merkle (domain-separated),
// offer (EIP-712 signing), verify (buyer pre-payment checks), dispute (proof-of-misbehaviour builder).
export { chain, stablecoin } from "@keyturn/config";

/** Fixed chunk size in bytes used for fingerprints and encryption. */
export const CHUNK_SIZE = 1024;
