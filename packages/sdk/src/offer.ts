import { hashTypedData, recoverTypedDataAddress, type Address, type Hex, type LocalAccount } from "viem";

/** EIP-712 Offer, mirrors Keyturn.Offer. */
export interface Offer {
  listingId: bigint;
  contentRoot: Hex;
  orderRoot: Hex;
  keyCommit: Hex;
  buyer: Address;
  price: bigint;
  chunkCount: number;
  chunkSize: number;
  fileLength: bigint;
  expiry: bigint;
  nonce: bigint;
}

export const offerTypes = {
  Offer: [
    { name: "listingId", type: "uint256" },
    { name: "contentRoot", type: "bytes32" },
    { name: "orderRoot", type: "bytes32" },
    { name: "keyCommit", type: "bytes32" },
    { name: "buyer", type: "address" },
    { name: "price", type: "uint256" },
    { name: "chunkCount", type: "uint32" },
    { name: "chunkSize", type: "uint32" },
    { name: "fileLength", type: "uint64" },
    { name: "expiry", type: "uint64" },
    { name: "nonce", type: "uint256" },
  ],
} as const;

export const offerDomain = (chainId: number, keyturn: Address) =>
  ({ name: "Keyturn", version: "1", chainId, verifyingContract: keyturn }) as const;

export const offerDigest = (offer: Offer, chainId: number, keyturn: Address): Hex =>
  hashTypedData({ domain: offerDomain(chainId, keyturn), types: offerTypes, primaryType: "Offer", message: offer });

export function signOffer(account: LocalAccount, offer: Offer, chainId: number, keyturn: Address): Promise<Hex> {
  return account.signTypedData({ domain: offerDomain(chainId, keyturn), types: offerTypes, primaryType: "Offer", message: offer });
}

export function recoverOfferSigner(offer: Offer, signature: Hex, chainId: number, keyturn: Address): Promise<Address> {
  return recoverTypedDataAddress({
    domain: offerDomain(chainId, keyturn),
    types: offerTypes,
    primaryType: "Offer",
    message: offer,
    signature,
  });
}

// ───────────── JSON wire format (bigints as decimal strings) ─────────────

export type OfferJson = { [K in keyof Offer]: Offer[K] extends bigint ? string : Offer[K] };

export const offerToJson = (o: Offer): OfferJson => ({
  ...o,
  listingId: o.listingId.toString(),
  price: o.price.toString(),
  fileLength: o.fileLength.toString(),
  expiry: o.expiry.toString(),
  nonce: o.nonce.toString(),
});

export const offerFromJson = (o: OfferJson): Offer => ({
  ...o,
  listingId: BigInt(o.listingId),
  price: BigInt(o.price),
  fileLength: BigInt(o.fileLength),
  expiry: BigInt(o.expiry),
  nonce: BigInt(o.nonce),
});
