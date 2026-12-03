"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { ActivityEvent } from "@/app/api/activity/route";
import { describe } from "@/lib/events";
import { ago } from "@/lib/format";
import { Notice, TxLink, useNow } from "@/components/ui";

export default function Activity() {
  const [events, setEvents] = useState<ActivityEvent[]>();
  const [error, setError] = useState<string>();
  const now = useNow(15_000);

  useEffect(() => {
    const load = () =>
      fetch("/api/activity")
        .then(async (r) => {
          const j = await r.json();
          if (!r.ok) throw new Error(j.error);
          setEvents([...j.events].reverse());
          setError(undefined);
        })
        .catch((e) => setError(e.message || "Could not load activity. Retrying…"));
    load();
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, []);

  const n = (name: string) => events?.filter((e) => e.name === name).length ?? 0;

  return (
    <div className="wrap page">
      <div className="page-head">
        <h1 className="page-title">On-chain activity</h1>
        <p className="lede">Everything the Keyturn contract has done, read from its event log on the Aevum testnet. Each row links to its transaction.</p>
      </div>

      <div className="grid-4" style={{ marginBottom: 28 }}>
        {[
          ["Orders paid", n("OrderPaid")],
          ["Delivered", n("OrderCompleted")],
          ["Sellers caught", n("SellerSlashed")],
          ["Refunded, no key", n("OrderRefunded")],
        ].map(([label, v]) => (
          <div key={label} className="card">
            <div className="price num">{events ? v : "…"}</div>
            <div className="small muted" style={{ marginTop: 6 }}>{label}</div>
          </div>
        ))}
      </div>

      {error && !events && <Notice kind="bad">{error}</Notice>}
      {!events && !error && <div className="skeleton" style={{ minHeight: 320 }} />}
      {events && (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>When</th>
                <th>What happened</th>
                <th>Transaction</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e, i) => {
                const d = describe(e);
                return (
                  <tr key={e.tx + e.name + i}>
                    <td className="muted small" style={{ whiteSpace: "nowrap" }}>{ago(e.time, now) || `block ${e.block}`}</td>
                    <td>
                      {d.tone && <span className={`dot ${d.tone === "bad" ? "bad" : ""}`} style={{ display: "inline-block", marginRight: 10 }} />}
                      {d.href ? <Link className="link" href={d.href}>{d.text}</Link> : d.text}
                    </td>
                    <td><TxLink hash={e.tx} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
