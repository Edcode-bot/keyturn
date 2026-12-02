#!/usr/bin/env node
// Builds the demo product: an original CSV of Aevum testnet block statistics, sampled every 100 blocks.
// Usage: node tools/make-demo-dataset.mjs [rows=60] > demo/aevum-blocks-sample.csv
const RPC = "https://rpc-test.qday.info";
const rows = Number(process.argv[2] ?? 60);

async function rpc(method, params) {
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const j = await res.json();
  if (j.error) throw new Error(j.error.message);
  return j.result;
}

const h = (x) => Number(BigInt(x));
const head = h(await rpc("eth_blockNumber", []));
console.log("block,timestamp_utc,gas_used,gas_limit,tx_count,base_fee_gwei");
for (let i = rows - 1; i >= 0; i--) {
  const b = await rpc("eth_getBlockByNumber", ["0x" + (head - i * 100).toString(16), false]);
  const fee = b.baseFeePerGas ? (h(b.baseFeePerGas) / 1e9).toFixed(4) : "";
  console.log(
    [h(b.number), new Date(h(b.timestamp) * 1000).toISOString(), h(b.gasUsed), h(b.gasLimit), b.transactions.length, fee].join(","),
  );
}
