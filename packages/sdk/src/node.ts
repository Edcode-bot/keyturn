/**
 * Node-only helpers (never import from browser code).
 * Loads signers from Foundry's encrypted keystores (Web3 Secret Storage v3: scrypt + aes-128-ctr), so
 * raw private keys never need to sit in .env files on a developer machine.
 */
import { createDecipheriv, scryptSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { bytesToHex, hexToBytes, keccak256, type Hex } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";

export function decryptKeystore(json: string, password: string): Hex {
  const ks = JSON.parse(json);
  const c = ks.crypto ?? ks.Crypto;
  if (c.kdf !== "scrypt") throw new Error(`Unsupported keystore kdf: ${c.kdf}`);
  const { n, r, p, dklen, salt } = c.kdfparams;
  const dk = scryptSync(password, Buffer.from(salt, "hex"), dklen, { N: n, r, p, maxmem: 256 * n * r + 1024 * 1024 });
  const ciphertext = Buffer.from(c.ciphertext, "hex");
  const mac = keccak256(new Uint8Array(Buffer.concat([dk.subarray(16, 32), ciphertext])));
  if (mac.slice(2).toLowerCase() !== String(c.mac).toLowerCase()) throw new Error("Wrong keystore password");
  const decipher = createDecipheriv("aes-128-ctr", dk.subarray(0, 16), Buffer.from(c.cipherparams.iv, "hex"));
  return bytesToHex(new Uint8Array(Buffer.concat([decipher.update(ciphertext), decipher.final()])));
}

/**
 * Signer from, in order: PRIVATE_KEY-style env var, or a Foundry keystore name + password file.
 * @param name keystore name in ~/.foundry/keystores (e.g. "keyturn-buyer")
 */
export function loadAccount(opts: { privateKeyEnv?: string; keystore?: string; passwordFile?: string }): PrivateKeyAccount {
  const envKey = opts.privateKeyEnv ? process.env[opts.privateKeyEnv] : undefined;
  if (envKey) return privateKeyToAccount(envKey as Hex);
  if (!opts.keystore) throw new Error(`Set ${opts.privateKeyEnv ?? "a private key"} or choose a keystore`);
  const path = opts.keystore.includes("/") || opts.keystore.includes("\\") ? opts.keystore : join(homedir(), ".foundry", "keystores", opts.keystore);
  const pwFile = opts.passwordFile ?? join(homedir(), ".foundry", "keyturn-pass.txt");
  const password = readFileSync(/*turbopackIgnore: true*/ pwFile, "utf8").replace(/\r?\n$/, "");
  return privateKeyToAccount(decryptKeystore(readFileSync(/*turbopackIgnore: true*/ path, "utf8"), password));
}

export { hexToBytes };
