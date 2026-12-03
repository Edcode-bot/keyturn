/**
 * THE one place for chain-specific values.
 * Porting Keyturn to another EVM chain (e.g. Base + USDC) means editing this file and redeploying.
 *
 * Aevum quirks:
 *  - EVM is Shanghai: compile with evm_version = "shanghai" (no MCOPY / TSTORE / blobs).
 *  - eth_getLogs covers at most 1,000 blocks per call: read logs in chunks.
 *  - No WebSocket RPC: poll over HTTPS.
 *  - Send legacy (type 0) transactions.
 */
import { defineChain, type Address } from "viem";

// Works in Node and in browsers (where `process` may not exist).
const env = (name: string): string | undefined =>
  typeof process !== "undefined" && process.env ? process.env[name] : undefined;

export const chain = defineChain({
  id: 44005,
  name: "QDay Aevum Testnet",
  nativeCurrency: { name: "Test QDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc-test.qday.info"] } },
  blockExplorers: { default: { name: "Aevum Explorer", url: "https://explorer-test.qday.info" } },
  contracts: { multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" } },
  testnet: true,
});

/** Local fork of Aevum (anvil --fork-url ... --chain-id 440050). */
export const forkChain = defineChain({
  ...chain,
  id: 440050,
  name: "Aevum fork (local)",
  rpcUrls: { default: { http: ["http://127.0.0.1:8555"] } },
  blockExplorers: undefined,
});

/** The payment stablecoin. */
export const stablecoin = {
  address: "0x456569838f1d43009A91ebA4263147Afd7233483" as Address,
  symbol: "tUSD8",
  decimals: 6,
  /** EIP-712 domain used by permit (EIP-2612) and transferWithAuthorization (EIP-3009). */
  eip712: { name: "tUSD8", version: "2" },
} as const;

/** Deployed Keyturn contracts (see deployments/aevum-testnet.json). Override with env for a redeploy. */
export const keyturnAddress = (env("KEYTURN_ADDRESS") ?? "0xBd2C782E7EC480Cd836955d970e3AB595A1A8Cd0") as Address;
export const receiptAddress = (env("KEYTURN_RECEIPT_ADDRESS") ??
  "0x05c97B81D2C6eb85916C89E9c46651193A1BFdBa") as Address;
/** Block the contracts were deployed in: start log scans here. */
export const deployBlock = 4686080n;

/** Largest block range a single eth_getLogs call may cover. */
export const MAX_LOG_RANGE = 1000n;

/** Use legacy transactions on this chain. */
export const TX_TYPE = "legacy" as const;

export const links = {
  explorer: "https://explorer-test.qday.info",
  faucet: "https://faucet.qday.info",
} as const;

export const txUrl = (hash: string) => `${links.explorer}/tx/${hash}`;
export const addressUrl = (address: string) => `${links.explorer}/address/${address}`;
