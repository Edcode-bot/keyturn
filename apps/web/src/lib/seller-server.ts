/**
 * Server-only: the "house" seller service that backs the demo listings on this site.
 * It is the same code any seller can run on their own machine (apps/seller) — here it runs as
 * serverless route handlers. Stateless: per-order keys derive from SELLER_SECRET + the offer nonce.
 *
 * Env (hosted): SELLER_PRIVATE_KEY, SELLER_SECRET — a TEST wallet only.
 * Local dev falls back to the Foundry keystore "keyturn-seller" and ~/.foundry/keyturn-seller-secret.txt.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { KeyturnClient, SellerError, createSellerService, explainError, type CatalogItem, type SellerService } from "@keyturn/sdk";

let cached: Promise<SellerService> | undefined;

async function build(): Promise<SellerService> {
  const dir = join(process.cwd(), "catalog");
  const raw = JSON.parse(readFileSync(join(dir, "catalog.json"), "utf8")) as Array<Record<string, any>>;
  const items: CatalogItem[] = raw.map((e) => ({
    listingId: BigInt(e.listingId),
    title: e.title,
    description: e.description,
    filename: e.filename,
    mime: e.mime ?? "application/octet-stream",
    file: new Uint8Array(readFileSync(join(dir, e.path))),
    cheatChunk: typeof e.cheatChunk === "number" ? e.cheatChunk : undefined,
  }));

  let account;
  if (process.env.SELLER_PRIVATE_KEY) {
    account = privateKeyToAccount(process.env.SELLER_PRIVATE_KEY as Hex);
  } else {
    const { loadAccount } = await import("@keyturn/sdk/node");
    account = loadAccount({ keystore: process.env.SELLER_KEYSTORE ?? "keyturn-seller" });
  }

  let secret = process.env.SELLER_SECRET as Hex | undefined;
  const secretFile = join(homedir(), ".foundry", "keyturn-seller-secret.txt");
  if (!secret && existsSync(/*turbopackIgnore: true*/ secretFile)) secret = readFileSync(/*turbopackIgnore: true*/ secretFile, "utf8").trim() as Hex;
  if (!secret) throw new Error("SELLER_SECRET is not set");

  return createSellerService({ items, secret, account, client: new KeyturnClient({ account }) });
}

export function sellerService(): Promise<SellerService> {
  cached ??= build().catch((e) => {
    cached = undefined;
    throw e;
  });
  return cached;
}

/** Runs a handler and turns errors into plain-language JSON. */
export async function respond(fn: (svc: SellerService) => Promise<unknown> | unknown, cacheControl = "no-store"): Promise<Response> {
  try {
    return Response.json(await fn(await sellerService()), { headers: { "cache-control": cacheControl } });
  } catch (e) {
    const status = e instanceof SellerError ? e.status : 500;
    const error = e instanceof SellerError ? e.message : `Seller service problem: ${explainError(e)}`;
    return Response.json({ error }, { status });
  }
}
