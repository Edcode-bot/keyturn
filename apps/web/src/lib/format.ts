import { formatUnits, parseUnits } from "viem";
import { config } from "@keyturn/sdk";

const { stablecoin } = config;

/** 200000n -> "0.20" */
export function amount(v: bigint | string): string {
  const s = formatUnits(BigInt(v), stablecoin.decimals);
  const [i, f = ""] = s.split(".");
  return `${i}.${f.padEnd(2, "0")}`;
}

export const money = (v: bigint | string) => `${amount(v)} ${stablecoin.symbol}`;

/** "0.2" -> 200000n; undefined if not a positive amount */
export function parseMoney(s: string): bigint | undefined {
  if (!/^\d+(\.\d{1,6})?$/.test(s.trim())) return undefined;
  const v = parseUnits(s.trim(), stablecoin.decimals);
  return v > 0n ? v : undefined;
}

export const short = (hex: string, lead = 6, tail = 4) => (hex.length > lead + tail + 2 ? `${hex.slice(0, lead)}…${hex.slice(-tail)}` : hex);

export function bytes(n: number): string {
  if (n < 1024) return `${n} bytes`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function ago(unixSeconds: number, now = Date.now()): string {
  if (!unixSeconds) return "";
  const s = Math.max(0, Math.round(now / 1000 - unixSeconds));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

/** 125 -> "2:05" */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Listing text comes from sellers and is untrusted: shorten it and strip control characters. */
export const clean = (s: unknown, max: number) =>
  String(s ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .slice(0, max);
