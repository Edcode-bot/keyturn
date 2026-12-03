"use client";

import { useEffect, useState } from "react";

/** Counts read from the contract's own event log. Falls back to the figures at deployment time. */
export function LiveFacts() {
  const [f, setF] = useState({ paid: 4, completed: 2, caught: 2 });
  useEffect(() => {
    fetch("/api/activity")
      .then((r) => r.json())
      .then((j) => {
        const ev: { name: string }[] = j.events ?? [];
        if (!ev.length) return;
        const n = (name: string) => ev.filter((e) => e.name === name).length;
        setF({ paid: n("OrderPaid"), completed: n("OrderCompleted"), caught: n("SellerSlashed") });
      })
      .catch(() => {});
  }, []);
  return (
    <div className="hero-fact">
      <div>
        <b className="num">{f.paid}</b>
        <span>orders paid on Aevum testnet</span>
      </div>
      <div>
        <b className="num">{f.completed}</b>
        <span>delivered and settled</span>
      </div>
      <div>
        <b className="num">{f.caught}</b>
        <span>cheating sellers caught</span>
      </div>
    </div>
  );
}
