"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useWallet } from "@/lib/wallet";
import { loadListings, type ShopListing } from "@/lib/listings";
import { bytes, money, short } from "@/lib/format";
import { Notice, Pieces } from "@/components/ui";

export default function Browse() {
  const { read } = useWallet();
  const [items, setItems] = useState<ShopListing[]>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    loadListings(read)
      .then(setItems)
      .catch(() => setError("Could not read listings from the Aevum network. Check your connection and reload."));
  }, [read]);

  return (
    <div className="wrap page">
      <div className="page-head">
        <h1 className="page-title">Files for sale</h1>
        <p className="lede">Every listing is a fingerprint, a price and a seller deposit on the contract. Pay in tUSD8; get that exact file or your money back.</p>
      </div>

      {error && <Notice kind="bad">{error}</Notice>}
      {!items && !error && (
        <div className="grid-2">
          <div className="skeleton" style={{ minHeight: 220 }} />
          <div className="skeleton" style={{ minHeight: 220 }} />
        </div>
      )}
      {items?.length === 0 && <Notice>Nothing is listed yet. <Link className="link" href="/sell">List the first file</Link>.</Notice>}

      <div className="grid-2 browse-grid">
        {items?.map(({ chain, meta }) => (
          <Link key={chain.listingId.toString()} href={`/listing/${chain.listingId}`} className="card stack">
            <div className="spread">
              <span className="tag">listing #{chain.listingId.toString()}</span>
              {!meta && <span className="tag warn">seller offline</span>}
            </div>
            <h2 className="h3" style={{ fontSize: "1.25rem" }}>{meta?.title ?? `Listing #${chain.listingId}`}</h2>
            <p className="muted" style={{ display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
              {meta?.description ?? "The seller's service is not answering right now, so the title and file cannot be shown. The on-chain facts below are still valid."}
            </p>
            {meta && <Pieces count={meta.chunkCount} locked free={meta.sampleIndices} />}
            <hr className="rule" />
            <div className="spread">
              <span className="price">
                {money(chain.price).split(" ")[0]}
                <small>tUSD8</small>
              </span>
              <span className="small muted" style={{ textAlign: "right" }}>
                {meta ? `${bytes(meta.fileLength)} · ` : ""}seller {short(chain.seller)}
                <br />
                deposit at stake {money(chain.bond)}
              </span>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
