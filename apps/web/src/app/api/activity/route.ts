import { decodeEventLog, type Hex } from "viem";
import { config, keyturnAbi, KeyturnClient } from "@keyturn/sdk";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export interface ActivityEvent {
  name: string;
  args: Record<string, string>;
  tx: string;
  block: number;
  time: number; // unix seconds, 0 if unknown
}

const EXPLORER_API = `${config.links.explorer}/api`;
let cache: { at: number; events: ActivityEvent[] } | undefined;

const plain = (args: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(args).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : String(v)]));

/** The explorer returns the contract's whole log history in one call (the RPC allows only 1,000 blocks). */
async function fromExplorer(): Promise<ActivityEvent[]> {
  const out: ActivityEvent[] = [];
  let from = Number(config.deployBlock);
  for (let page = 0; page < 10; page++) {
    const url = `${EXPLORER_API}?module=logs&action=getLogs&fromBlock=${from}&toBlock=latest&address=${config.keyturnAddress}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(12_000), cache: "no-store" });
    const j = (await res.json()) as { result?: Array<{ topics: (Hex | null)[]; data: Hex; transactionHash: string; blockNumber: string; timeStamp: string; logIndex: string }> };
    const rows = Array.isArray(j.result) ? j.result : [];
    for (const r of rows) {
      try {
        const ev = decodeEventLog({ abi: keyturnAbi, data: r.data, topics: r.topics.filter(Boolean) as [Hex, ...Hex[]] });
        out.push({ name: ev.eventName, args: plain(ev.args as Record<string, unknown>), tx: r.transactionHash, block: Number(r.blockNumber), time: Number(r.timeStamp) });
      } catch {}
    }
    if (rows.length < 1000) break;
    from = Number(rows[rows.length - 1].blockNumber) + 1;
  }
  const seen = new Set<string>();
  return out.filter((e) => {
    const k = `${e.tx}:${e.name}:${JSON.stringify(e.args)}`;
    return seen.has(k) ? false : (seen.add(k), true);
  });
}

/** Fallback: the last ~4 hours straight from the RPC, in 1,000-block windows. */
async function fromRpc(): Promise<ActivityEvent[]> {
  const client = new KeyturnClient();
  const latest = await client.publicClient.getBlockNumber();
  const start = latest - 5000n > config.deployBlock ? latest - 5000n : config.deployBlock;
  const evs = await client.getEvents(start, latest);
  return evs.map((e) => ({
    name: e.eventName,
    args: plain(e.args as Record<string, unknown>),
    tx: e.transactionHash,
    block: Number(e.blockNumber),
    time: 0,
  }));
}

export async function GET(req: Request) {
  if (!cache || Date.now() - cache.at > 6000) {
    try {
      cache = { at: Date.now(), events: await fromExplorer() };
    } catch {
      try {
        cache = { at: Date.now(), events: await fromRpc() };
      } catch {
        if (!cache) return Response.json({ error: "Could not load activity from the network. Try again in a moment." }, { status: 502 });
      }
    }
  }
  const order = new URL(req.url).searchParams.get("order");
  const events = order ? cache.events.filter((e) => e.args.orderId === order) : cache.events;
  return Response.json({ events }, { headers: { "cache-control": "no-store" } });
}
