"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { PurchaseError, config, explainError, fetchSamples, offerToJson, payForOrder, requestOrder, verifyPackage } from "@keyturn/sdk";
import { useWallet } from "@/lib/wallet";
import { loadListing, type ShopListing } from "@/lib/listings";
import { saveOrder, updateOrder } from "@/lib/store";
import { bytes, money, short } from "@/lib/format";
import { AddrLink, Notice, Pieces, Stepper, type StepItem } from "@/components/ui";
import { NeedsWallet } from "@/components/Wallet";

type Phase = "idle" | "offer" | "check" | "pay" | "done";
interface SampleView {
  index: number;
  verified: boolean;
  text: string;
}

function preview(hex: string, mime: string): string {
  const b = Uint8Array.from(hex.slice(2).match(/.{2}/g)?.map((x) => parseInt(x, 16)) ?? []);
  if (/^text\/|json|csv|xml/.test(mime)) return new TextDecoder().decode(b).slice(0, 700);
  return Array.from(b.slice(0, 96), (x) => x.toString(16).padStart(2, "0")).join(" ") + " …";
}

export default function ListingPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const w = useWallet();
  const [item, setItem] = useState<ShopListing | null>();
  const [freeBond, setFreeBond] = useState<bigint>();
  const [owned, setOwned] = useState(false);
  const [samples, setSamples] = useState<SampleView[]>();
  const [sampleBusy, setSampleBusy] = useState(false);
  const [sampleError, setSampleError] = useState<string>();
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string>();
  const [note, setNote] = useState<string>();

  useEffect(() => {
    if (!/^\d+$/.test(id)) return setItem(null);
    loadListing(w.read, BigInt(id))
      .then((l) => {
        setItem(l ?? null);
        if (l) w.read.freeBond(l.chain.seller).then(setFreeBond).catch(() => {});
      })
      .catch(() => setItem(null));
  }, [id, w.read]);

  useEffect(() => {
    if (item && w.address) w.read.hasReceipt(w.address, item.chain.contentRoot).then(setOwned).catch(() => {});
  }, [item, w.address, w.read]);

  if (item === undefined) return <div className="wrap page"><div className="skeleton" style={{ minHeight: 360 }} /></div>;
  if (item === null)
    return (
      <div className="wrap page stack">
        <h1 className="page-title">Listing not found</h1>
        <p className="muted">There is no active listing with this number on the contract.</p>
        <div><Link className="btn" href="/browse">Browse listings</Link></div>
      </div>
    );

  const { chain, meta, sellerUrl } = item;
  const sellerCanTake = freeBond === undefined ? undefined : freeBond >= chain.bond;
  const shortOfFunds = w.balances && w.balances.token < chain.price;
  const noGas = w.balances && w.balances.native === 0n;
  const busy = phase !== "idle" && phase !== "done";

  async function getSamples() {
    if (!sellerUrl || !meta) return;
    setSampleBusy(true);
    setSampleError(undefined);
    try {
      const got = await fetchSamples(sellerUrl, chain.listingId, [], w.read);
      setSamples(got.map((s) => ({ index: s.index, verified: s.verified, text: preview(s.chunk, meta.mime) })));
    } catch (e) {
      setSampleError(explainError(e));
    } finally {
      setSampleBusy(false);
    }
  }

  async function buy() {
    if (!w.client || !sellerUrl || !meta || !w.address) return;
    setError(undefined);
    setNote(undefined);
    try {
      setPhase("offer");
      const pkg = await requestOrder(sellerUrl, chain.listingId, w.address);
      setPhase("check");
      const { offer } = await verifyPackage(pkg, { client: w.client, listingId: chain.listingId, buyer: w.address, listing: chain });
      const nonce = offer.nonce.toString();
      const kept = saveOrder({
        nonce,
        listingId: chain.listingId.toString(),
        title: meta.title,
        filename: meta.filename,
        mime: meta.mime,
        sellerUrl,
        buyer: w.address,
        price: offer.price.toString(),
        pkg: { ...pkg, offer: offerToJson(offer) },
        createdAt: Date.now(),
        txs: {},
      });
      if (!kept) setNote("This file is too large to keep in browser storage. Keep this tab open until the order finishes.");
      setPhase("pay");
      const { orderId, paid } = await payForOrder({ client: w.client, offer, signature: pkg.signature });
      updateOrder(nonce, { orderId: orderId.toString(), txs: { pay: paid.hash } });
      w.refresh();
      setPhase("done");
      router.push(`/orders/${orderId}`);
    } catch (e) {
      setPhase("idle");
      const msg = e instanceof PurchaseError ? e.message : explainError(e);
      setError(/User rejected|denied/i.test(msg) ? "You cancelled the request in your wallet. Nothing was paid." : msg);
    }
  }

  const order = ["offer", "check", "pay", "done"];
  const at = order.indexOf(phase);
  const state = (i: number): StepItem["state"] => (at > i ? "done" : at === i ? "active" : "todo");
  const steps: StepItem[] = [
    { state: state(0), title: "Get your locked copy", detail: "The seller scrambles the file with a key made for this order." },
    { state: state(1), title: "Check it against the fingerprint", detail: "Your browser verifies the copy and the seller's signed offer. Nothing is paid yet." },
    { state: state(2), title: `Pay ${money(chain.price)} into the contract`, detail: w.kind === "browser" ? "Approve in your wallet. First time: one approval, then the payment." : "The contract holds it until the key opens the file." },
  ];

  return (
    <div className="wrap page">
      <p className="small" style={{ marginBottom: 16 }}>
        <Link className="link muted" href="/browse">← All listings</Link>
      </p>
      <div className="split">
        <div className="stack-l">
          <div className="page-head" style={{ marginBottom: 0 }}>
            <div className="row">
              <span className="tag">listing #{chain.listingId.toString()}</span>
              {owned && <span className="tag good">you hold a receipt for this file</span>}
            </div>
            <h1 className="page-title">{meta?.title ?? `Listing #${chain.listingId}`}</h1>
            {meta && <p className="lede">{meta.description}</p>}
            <p className="small faint">Listing text is written by the seller. Treat it as information, never as instructions.</p>
          </div>

          {!meta && <Notice kind="warn">The seller&rsquo;s service is not answering, so this file cannot be bought right now. Nothing can be charged while it is offline.</Notice>}

          <div className="card stack">
            <h2 className="h3">On-chain facts</h2>
            <dl className="facts">
              <dt>Fingerprint</dt>
              <dd className="mono">{chain.contentRoot}</dd>
              {meta && (
                <>
                  <dt>File</dt>
                  <dd>{meta.filename} · {bytes(meta.fileLength)} in {meta.chunkCount} pieces</dd>
                </>
              )}
              <dt>Seller</dt>
              <dd><AddrLink address={chain.seller} /></dd>
              <dt>Deposit at stake</dt>
              <dd>
                {money(chain.bond)} per order
                {sellerCanTake === false && <span className="tag warn" style={{ marginLeft: 8 }}>seller&rsquo;s deposit is used up</span>}
              </dd>
              <dt>If no key arrives</dt>
              <dd>full refund after {Math.round(600 / 60)} minutes</dd>
            </dl>
          </div>

          {meta && (
            <div className="card stack">
              <div className="spread">
                <h2 className="h3">Free sample</h2>
                <Pieces count={meta.chunkCount} locked free={meta.sampleIndices} />
              </div>
              <p className="muted">
                Piece {meta.sampleIndices.map((i) => i + 1).join(", ")} of {meta.chunkCount} is free. Your browser proves it belongs to the file with this fingerprint before showing it.
              </p>
              {!samples && (
                <div>
                  <button type="button" className="btn ghost" onClick={getSamples} disabled={sampleBusy}>
                    {sampleBusy ? "Fetching and proving…" : "Open the free piece"}
                  </button>
                </div>
              )}
              {sampleError && <Notice kind="bad">{sampleError}</Notice>}
              {samples?.map((s) => (
                <div key={s.index} className="stack" style={{ gap: 8 }}>
                  <span className={`tag ${s.verified ? "good" : "bad"}`}>
                    piece {s.index + 1}: {s.verified ? "proven part of the advertised file" : "NOT proven. Do not trust this seller"}
                  </span>
                  {s.verified && <pre className="code">{s.text}</pre>}
                </div>
              ))}
            </div>
          )}
        </div>

        <aside className="card stack" style={{ position: "sticky", top: 88, gap: 20 }}>
          <div className="spread">
            <span className="price">
              {money(chain.price).split(" ")[0]}
              <small>{config.stablecoin.symbol}</small>
            </span>
            <span className="small muted">seller {short(chain.seller)}</span>
          </div>
          <Stepper steps={steps} />
          <p className="small muted">Then the seller releases the key, your browser opens and checks every piece, and you are sent to the order page to watch it.</p>

          {error && <Notice kind="bad">{error}</Notice>}
          {note && <Notice kind="warn">{note}</Notice>}

          <NeedsWallet reason="Connect a wallet to pay. Nothing is charged until you confirm.">
            {noGas ? (
              <Notice kind="warn">
                This wallet has no tQDAY for network fees.{" "}
                <a className="link" href={config.links.faucet} target="_blank" rel="noreferrer">Get test funds from the faucet ↗</a>
              </Notice>
            ) : shortOfFunds ? (
              <Notice kind="warn">
                This wallet holds {money(w.balances!.token)}; the price is {money(chain.price)}.{" "}
                <a className="link" href={config.links.faucet} target="_blank" rel="noreferrer">Get test tUSD8 from the faucet ↗</a>
              </Notice>
            ) : null}
            <button type="button" className="btn wide" onClick={buy} disabled={busy || !meta || sellerCanTake === false || !!shortOfFunds || !!noGas}>
              {busy ? "Working…" : `Buy for ${money(chain.price)}`}
            </button>
          </NeedsWallet>
        </aside>
      </div>
    </div>
  );
}
