/**
 * Copies the hosted seller's TEST key and secret into Vercel as sensitive environment variables,
 * straight from the local Foundry keystore. Values are piped to the Vercel CLI and never printed.
 * Usage: npx tsx tools/vercel-env.ts   (after `npx vercel login` and `npx vercel link`)
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { decryptKeystore } from "../packages/sdk/src/node";

const dir = join(homedir(), ".foundry");
const password = readFileSync(join(dir, "keyturn-pass.txt"), "utf8").replace(/\r?\n$/, "");
const values: Record<string, string> = {
  SELLER_PRIVATE_KEY: decryptKeystore(readFileSync(join(dir, "keystores", process.env.SELLER_KEYSTORE ?? "keyturn-seller"), "utf8"), password),
  SELLER_SECRET: readFileSync(join(dir, "keyturn-seller-secret.txt"), "utf8").trim(),
};

for (const [name, value] of Object.entries(values)) {
  const r = spawnSync("npx", ["vercel", "env", "add", name, "production", "--sensitive", "--force"], {
    input: value,
    shell: true,
    encoding: "utf8",
  });
  const ok = r.status === 0;
  console.log(`${name}: ${ok ? "saved to Vercel (production, sensitive)" : "FAILED"}`);
  if (!ok) {
    console.log((r.stderr || r.stdout).split(value).join("[hidden]").slice(-400));
    process.exit(1);
  }
}
