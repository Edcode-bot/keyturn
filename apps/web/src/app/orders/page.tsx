"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { ActivityEvent } from "@/app/api/activity/route";
import { useWallet } from "@/lib/wallet";
import { myOrders, type SavedOrder } from "@/lib/store";
import { ago, money } from "@/lib/format";
import { Notice, useNow } from "@/components/ui";

const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

export default function Orders() {
  const w = useWallet();
  const router = useRouter();
  const now = useNow(15_000);
  const [local, setLocal] = useState<SavedOrder[]>([]);
  const [events, setEvents] = useState<ActivityEvent[]>();
  const [lookup, setLookup] = useState("");

  useEffect(() => {
    setLocal(myOrders());
    fetch("/api/activity")
      .then((r) => r.json())
      .then((j) => setEvents(j.events ?? []))
      .catch(() => setEvents([]));
  }, []);

  const outcome = (orderId: string) => {
    const names = events?.filter((e) => e.args.orderId === orderId).map((e) => e.name) ?? [];
    if (names.includes("OrderCompleted")) return <span className="tag good">delivered</span>;
    if (names.includes("SellerSlashed")) return <span className="tag bad">seller caught</span>;
    if (names.includes("OrderRefunded")) return <span className="tag">refunded</span>;
    if (names.includes("KeyRevealed")) return <span className="tag warn">checking</span>;
    return <span className="tag warn">waiting for key</span>;
  };

  const paid = events?.filter((e) => e.name === "OrderPaid") ?? [];
  const mine = w.address ? paid.filter((e) => same(e.args.buyer, w.address) || same(e.args.seller, w.address)).reverse() : [];
  const localIds = new Set(local.map((o) => o.orderId));
  const extra = mine.filter((e) => !localIds.has(e.args.orderId));

  return (
    <div className="wrap page">
      <div className="page-head">
        <h1 className="page-title">Your orders</h1>
        <p className="lede">Purchases made in this browser, and any order your connected wallet bought or sold.</p>
      </div>

      <form
        className="row"
        style={{ marginBottom: 28 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (/^\d+$/.test(lookup.trim())) router.push(`/orders/${lookup.trim()}`);
        }}
      >
        <div className="field" style={{ flex: "1 1 220px", maxWidth: 320 }}>
          <label htmlFor="lookup">Look up any order by number</label>
          <input id="lookup" className="input" inputMode="numeric" placeholder="e.g. 2" value={lookup} onChange={(e) => setLookup(e.target.value)} />
        </div>
        <button className="btn ghost" style={{ alignSelf: "end" }}>Open order</button>
      </form>

      {local.length === 0 && extra.length === 0 && (
        <Notice>
          No orders yet{w.address ? " for this wallet" : ""}. <Link className="link" href="/browse">Buy a file</Link>, or look at{" "}
          <Link className="link" href="/orders/2">order #2</Link>, where a cheating seller was caught.
        </Notice>
      )}

      <div className="stack">
        {local.map((o) => (
          <Link key={o.nonce} href={`/orders/${o.orderId}`} className="card">
            <div className="spread">
              <div className="row">
                <span className="tag">order #{o.orderId}</span>
                {outcome(o.orderId!)}
                <strong>{o.title}</strong>
              </div>
              <span className="muted small">{money(o.price)} · {ago(o.createdAt / 1000, now)}</span>
            </div>
          </Link>
        ))}
        {extra.map((e) => (
          <Link key={e.tx} href={`/orders/${e.args.orderId}`} className="card">
            <div className="spread">
              <div className="row">
                <span className="tag">order #{e.args.orderId}</span>
                {outcome(e.args.orderId)}
                <strong>{same(e.args.seller, w.address) ? "You sold" : "You bought"} listing #{e.args.listingId}</strong>
              </div>
              <span className="muted small">{money(e.args.price)} · {ago(e.time, now)}</span>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
