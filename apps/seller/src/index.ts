/**
 * Keyturn seller service — a small HTTP server anyone can run to sell files through Keyturn.
 *
 *   GET  /listings                         catalog with on-chain price and fingerprint
 *   GET  /listings/:id/samples?indices=0,3 free sample pieces, each with a Merkle proof
 *   POST /orders            {listingId, buyer}   per-buyer locked copy + signed offer
 *   POST /orders/:id/reveal {nonce}              releases the key once the chain shows "Paid"
 *
 * Env:
 *   SELLER_PRIVATE_KEY  or  SELLER_KEYSTORE (+ KEYSTORE_PASSWORD_FILE)   seller signer (default keystore: keyturn-seller)
 *   SELLER_SECRET       32-byte hex; default read from ~/.foundry/keyturn-seller-secret.txt
 *   CATALOG             path to catalog JSON (default: apps/seller/catalog.json)
 *   CHEAT               demo only, "listingId:chunkIndex" → that listing is sold with one fake piece
 *   PORT                default 8787
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Hex } from "viem";
import { KeyturnClient, SellerError, createSellerService, explainError, type CatalogItem } from "@keyturn/sdk";
import { loadAccount } from "@keyturn/sdk/node";

const here = dirname(fileURLToPath(import.meta.url));
const catalogPath = resolve(process.env.CATALOG ?? join(here, "..", "catalog.json"));
const port = Number(process.env.PORT ?? 8787);

function readSecret(): Hex {
  if (process.env.SELLER_SECRET) return process.env.SELLER_SECRET as Hex;
  const f = join(homedir(), ".foundry", "keyturn-seller-secret.txt");
  if (existsSync(f)) return readFileSync(f, "utf8").trim() as Hex;
  throw new Error("Set SELLER_SECRET (32-byte hex)");
}

function loadCatalog(): CatalogItem[] {
  const raw = JSON.parse(readFileSync(catalogPath, "utf8")) as Array<Record<string, any>>;
  const [cheatId, cheatChunk] = (process.env.CHEAT ?? "").split(":");
  return raw.map((e) => ({
    listingId: BigInt(e.listingId),
    title: e.title,
    description: e.description,
    filename: e.filename,
    mime: e.mime ?? "application/octet-stream",
    file: new Uint8Array(readFileSync(resolve(dirname(catalogPath), e.path))),
    cheatChunk: cheatId && String(e.listingId) === cheatId ? Number(cheatChunk) : undefined,
  }));
}

const account = loadAccount({
  privateKeyEnv: "SELLER_PRIVATE_KEY",
  keystore: process.env.SELLER_KEYSTORE ?? "keyturn-seller",
  passwordFile: process.env.KEYSTORE_PASSWORD_FILE,
});
const client = new KeyturnClient({ account });
const items = loadCatalog();
const svc = createSellerService({ items, secret: readSecret(), account, client });

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, {
    "content-type": "application/json",
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type",
    "access-control-allow-methods": "GET,POST,OPTIONS",
  });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<any> {
  let data = "";
  for await (const chunk of req) {
    data += chunk;
    if (data.length > 64_000) throw new SellerError("Request too large", 413);
  }
  try {
    return data ? JSON.parse(data) : {};
  } catch {
    throw new SellerError("Body must be JSON");
  }
}

const server = createServer(async (req, res) => {
  if (req.method === "OPTIONS") return send(res, 204, {});
  const url = new URL(req.url ?? "/", "http://localhost");
  const parts = url.pathname.split("/").filter(Boolean);
  try {
    if (req.method === "GET" && url.pathname === "/") return send(res, 200, { service: "keyturn-seller", seller: account.address });
    if (req.method === "GET" && parts[0] === "listings" && parts.length === 1) return send(res, 200, await svc.listListings());
    if (req.method === "GET" && parts[0] === "listings" && parts[2] === "samples") {
      const indices = (url.searchParams.get("indices") ?? "").split(",").filter(Boolean).map(Number);
      return send(res, 200, svc.samples(parts[1], indices));
    }
    if (req.method === "POST" && parts[0] === "orders" && parts.length === 1) {
      const b = await readBody(req);
      return send(res, 200, await svc.createOrder(String(b.listingId), b.buyer));
    }
    if (req.method === "POST" && parts[0] === "orders" && parts[2] === "reveal") {
      const b = await readBody(req);
      const out = await svc.releaseKey(parts[1], String(b.nonce));
      log(`order ${parts[1]}: key ${out.status}${out.tx ? " " + out.tx : ""}`);
      return send(res, 200, out);
    }
    send(res, 404, { error: "Not found" });
  } catch (e) {
    const status = e instanceof SellerError ? e.status : 500;
    send(res, status, { error: e instanceof SellerError ? e.message : explainError(e) });
  }
});

const log = (m: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);

const issues = await svc.selfCheck();
if (issues.length) {
  console.error("Catalog does not match the chain:\n - " + issues.join("\n - "));
  process.exit(1);
}
server.listen(port, () => {
  log(`Keyturn seller service on http://localhost:${port}  (seller ${account.address})`);
  for (const it of items) log(`  listing ${it.listingId}: ${it.title}${it.cheatChunk !== undefined ? `  [DEMO CHEAT: piece ${it.cheatChunk + 1} is fake]` : ""}`);
});
