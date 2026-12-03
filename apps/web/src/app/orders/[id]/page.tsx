"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { b64decode, checkDelivery, config, explainError, settleOrder, type OrderInfo } from "@keyturn/sdk";
import type { ActivityEvent } from "@/app/api/activity/route";
import { useWallet } from "@/lib/wallet";
import { findOrder, updateOrder, type SavedOrder } from "@/lib/store";
import { bytes, clock, money } from "@/lib/format";
import { AddrLink, Notice, Pieces, Stepper, TxLink, useNow, type StepItem } from "@/components/ui";
import { ConnectChoices } from "@/components/Wallet";

const TERMINAL = ["Completed", "Refunded", "Slashed"];
const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

export default function OrderPage() {
  const { id } = useParams<{ id: string }>();
  const w = useWallet();
  const now = useNow();
  const [order, setOrder] = useState<OrderInfo | null>();
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [saved, setSaved] = useState<SavedOrder>();
  const [working, setWorking] = useState<string>();
  const [error, setError] = useState<string>();
  const [loadError, setLoadError] = useState<string>();
  const started = useRef(false);
  const valid = /^\d+$/.test(id);

  const refresh = useCallback(async () => {
    if (!valid) return;
    try {
      const o = await w.read.getOrder(BigInt(id));
      setOrder(o.state === "None" ? null : o);
      setLoadError(undefined);
    } catch {
      setLoadError("Could not reach the Aevum network. Retrying…");
    }
    setSaved(findOrder(id));
    fetch(`/api/activity?order=${id}`)
      .then((r) => r.json())
      .then((j) => Array.isArray(j.events) && setEvents(j.events))
      .catch(() => {});
  }, [id, valid, w.read]);

  useEffect(() => {
    setSaved(findOrder(id));
    refresh();
  }, [id, refresh]);

  // Poll while the order is still moving (Aevum has no WebSocket).
  const moving = order && !TERMINAL.includes(order.state);
  // Keep polling until the explorer has indexed the final transaction, so its link can be shown.
  const settled = !moving && events.some((e) => ["OrderCompleted", "SellerSlashed", "OrderRefunded"].includes(e.name));
  useEffect(() => {
    if (!order || settled) return;
    const t = setInterval(refresh, 4000);
    return () => clearInterval(t);
  }, [order, settled, refresh]);

  const local = useMemo(() => saved && { cipher: saved.pkg.cipher.map(b64decode), plainHashes: saved.pkg.plainHashes }, [saved]);

  // The check itself needs no wallet: the key is public on-chain, the locked copy is in this browser.
  const check = useMemo(() => {
    if (!order || !local || /^0x0+$/.test(order.key)) return undefined;
    return checkDelivery(order.key, local.cipher, local.plainHashes);
  }, [order, local]);

  const iAmBuyer = same(w.address, order?.buyer);
  const canAct = !!w.client && iAmBuyer;

  const finish = useCallback(async () => {
    if (!w.client || !saved || !local) return;
    setError(undefined);
    setWorking("Asking the seller for the key…");
    try {
      await settleOrder({
        client: w.client,
        sellerUrl: saved.sellerUrl,
        orderId: BigInt(id),
        nonce: BigInt(saved.nonce),
        cipher: local.cipher,
        plainHashes: local.plainHashes,
        onStep: (s) => {
          setWorking(s.step === "key" ? "Key received. Opening and checking every piece…" : s.step === "opened" ? "File is correct. Confirming…" : undefined);
          if ("tx" in s) updateOrder(saved.nonce, { txs: { [s.step]: s.tx.hash } });
          refresh();
        },
      });
    } catch (e) {
      const msg = explainError(e);
      setError(/User rejected|denied/i.test(msg) ? "You cancelled the request in your wallet. The order is unchanged; you can finish it below." : msg);
    } finally {
      setWorking(undefined);
      w.refresh();
      refresh();
    }
  }, [w, saved, local, id, refresh]);

  // Run automatically, once, as soon as the buyer's wallet and the locked copy are both here.
  useEffect(() => {
    if (started.current || !canAct || !local || !order || TERMINAL.includes(order.state)) return;
    started.current = true;
    finish();
  }, [canAct, local, order, finish]);

  async function act(label: string, fn: () => Promise<unknown>) {
    setError(undefined);
    setWorking(label);
    try {
      await fn();
    } catch (e) {
      const msg = explainError(e);
      setError(/User rejected|denied/i.test(msg) ? "You cancelled the request in your wallet." : msg);
    } finally {
      setWorking(undefined);
      w.refresh();
      refresh();
    }
  }

  if (!valid || order === null)
    return (
      <div className="wrap page stack">
        <h1 className="page-title">Order not found</h1>
        <p className="muted">There is no order with this number on the contract.</p>
        <div><Link className="btn" href="/orders">Your orders</Link></div>
      </div>
    );
  if (!order)
    return (
      <div className="wrap page stack">
        {loadError && <Notice kind="warn">{loadError}</Notice>}
        <div className="skeleton" style={{ minHeight: 360 }} />
      </div>
    );

  const tx = (name: string) => events.find((e) => e.name === name)?.tx;
  const slashed = events.find((e) => e.name === "SellerSlashed");
  const secondsToKey = Number(order.revealDeadline) - now / 1000;
  const secondsToRelease = Number(order.disputeDeadline) - now / 1000;
  const pieceCount = local?.cipher.length ?? order.chunkCount;

  const steps: StepItem[] = [
    {
      state: "done",
      title: "Locked copy checked",
      detail: local ? `All ${pieceCount} pieces matched the listing's fingerprint before you paid.` : "The buyer's app checked the locked copy against the fingerprint before paying.",
    },
    { state: "done", title: `${money(order.price)} paid into the contract`, detail: "Held by the contract, not the seller.", tx: saved?.txs.pay ?? tx("OrderPaid") },
  ];

  if (order.state === "Paid") {
    steps.push(
      secondsToKey > 0
        ? { state: "active", title: "Waiting for the seller's key", detail: `The seller has ${clock(secondsToKey)} left. After that the money can be taken back.` }
        : { state: "bad", title: "The seller missed the deadline", detail: "No key was released. The payment can be refunded now." },
      { state: "todo", title: "Open and check the file" },
    );
  } else if (order.state === "Refunded") {
    steps.push({ state: "good", title: `No key arrived. ${money(order.price)} refunded`, detail: "The seller never released the key, so the contract returned the payment.", tx: saved?.txs.refunded ?? tx("OrderRefunded") });
  } else {
    steps.push({ state: "done", title: "Seller released the key", detail: "The key is public on-chain. Only this buyer's locked copy opens with it.", tx: tx("KeyRevealed") });
    if (order.state === "Revealed") {
      steps.push({
        state: check && !check.ok ? "bad" : "active",
        title: check ? (check.ok ? "File opened: every piece matches" : `Piece ${check.badIndex! + 1} is fake`) : "Checking window",
        detail: check
          ? check.ok
            ? "Confirming pays the seller now. Otherwise payment releases by itself when the window ends."
            : "Sending that one piece to the contract proves it. You get the refund and the seller's deposit."
          : secondsToRelease > 0
            ? `The buyer's app checks the file. Payment releases to the seller in ${clock(secondsToRelease)}.`
            : "The window has ended. Anyone can release the payment to the seller.",
      });
    } else if (order.state === "Completed") {
      steps.push({ state: "good", title: "Delivered. Seller paid", detail: `Receipt #${order.orderId} is recorded for the buyer and cannot be transferred.`, tx: saved?.txs.confirmed ?? tx("OrderCompleted") });
    } else {
      const k = slashed ? Number(slashed.args.chunkIndex) + 1 : check && !check.ok ? check.badIndex! + 1 : undefined;
      steps.push({
        state: "bad",
        title: `Fake piece proven${k ? `: piece ${k}` : ""}`,
        detail: `The contract checked it and paid the buyer ${money(order.price)} back plus the seller's ${money(order.bond)} deposit.`,
        tx: saved?.txs.disputed ?? tx("SellerSlashed"),
      });
    }
  }

  const file = check?.ok ? check.file : undefined;
  const isText = saved && /^text\/|json|csv|xml/.test(saved.mime);
  const download = () => {
    if (!file || !saved) return;
    const url = URL.createObjectURL(new Blob([file as BlobPart], { type: saved.mime }));
    const a = document.createElement("a");
    a.href = url;
    a.download = saved.filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  const tag =
    order.state === "Completed" ? <span className="tag good">delivered</span>
    : order.state === "Slashed" ? <span className="tag bad">seller caught</span>
    : order.state === "Refunded" ? <span className="tag">refunded</span>
    : order.state === "Revealed" ? <span className="tag warn">checking</span>
    : <span className="tag warn">waiting for key</span>;

  return (
    <div className="wrap page">
      <div className="page-head">
        <div className="row">
          <span className="tag">order #{order.orderId.toString()}</span>
          {tag}
        </div>
        <h1 className="page-title">{saved?.title ?? `Order #${order.orderId}`}</h1>
        <p className="muted">
          Listing <Link className="link" href={`/listing/${order.listingId}`}>#{order.listingId.toString()}</Link> · buyer <AddrLink address={order.buyer} /> · seller{" "}
          <AddrLink address={order.seller} />
          {order.mandateId > 0n && <> · bought by an agent under limit #{order.mandateId.toString()}</>}
        </p>
      </div>

      <div className="split">
        <div className="card stack" style={{ gap: 24 }}>
          <Pieces count={pieceCount} large locked={order.state === "Paid"} ok={order.state === "Completed" || !!check?.ok} bad={check && !check.ok ? check.badIndex : slashed ? Number(slashed.args.chunkIndex) : undefined} />
          <Stepper steps={steps} />
          {working && <Notice><span className="row" style={{ gap: 10 }}><span className="spinner" /> {working}</span></Notice>}
          {error && <Notice kind="bad">{error}</Notice>}
          {loadError && <Notice kind="warn">{loadError}</Notice>}

          {/* Actions that remain when something did not finish by itself */}
          {!working && order.state === "Paid" && secondsToKey <= 0 && (
            w.client ? (
              <button type="button" className="btn" onClick={() => act("Taking the refund…", () => w.client!.refundIfNoReveal(order.orderId))}>
                Refund {money(order.price)} to the buyer
              </button>
            ) : <Notice>Connect any wallet to trigger the refund. The money goes to the buyer, whoever clicks.</Notice>
          )}
          {!working && order.state === "Revealed" && check && canAct && (
            <button type="button" className="btn" onClick={finish}>
              {check.ok ? "Confirm and pay the seller" : "Send the proof and take the refund"}
            </button>
          )}
          {!working && order.state === "Revealed" && !check && secondsToRelease <= 0 && w.client && (
            <button type="button" className="btn ghost" onClick={() => act("Releasing the payment…", () => w.client!.finalize(order.orderId))}>
              Release the payment to the seller
            </button>
          )}
          {!working && moving && local && !canAct && (
            <div className="stack">
              <Notice kind="warn">
                {w.address && !iAmBuyer
                  ? "This order was paid from a different wallet. Switch to that wallet to finish it."
                  : "This browser holds the locked copy for this order. Connect the wallet that paid so it can be opened and checked."}
              </Notice>
              {!w.address && <ConnectChoices />}
            </div>
          )}
        </div>

        <div className="stack">
          {file && saved && (
            <div className="card stack">
              <div className="spread">
                <h2 className="h3">{saved.filename}</h2>
                <span className="tag good">matches the fingerprint</span>
              </div>
              <p className="muted small">{bytes(file.length)} · opened in your browser with the seller&rsquo;s key</p>
              {isText && <pre className="code" style={{ maxHeight: 220 }}>{new TextDecoder().decode(file.slice(0, 900))}</pre>}
              <button type="button" className="btn" onClick={download}>
                Download {saved.filename}
              </button>
            </div>
          )}

          {order.state === "Completed" && canAct && !order.rated && (
            <div className="card stack">
              <h2 className="h3">Rate this file</h2>
              <p className="muted small">Only buyers with a completed order can rate. The score is stored on-chain against the file&rsquo;s fingerprint.</p>
              <div className="row">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} type="button" className="btn ghost small" disabled={!!working} onClick={() => act("Saving your rating…", () => w.client!.rate(order.orderId, n))}>
                    {n}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="card stack">
            <h2 className="h3">Order facts</h2>
            <dl className="facts">
              <dt>Price</dt>
              <dd>{money(order.price)}</dd>
              <dt>Seller deposit at stake</dt>
              <dd>{money(order.bond)}</dd>
              <dt>Fingerprint</dt>
              <dd className="mono">{order.contentRoot}</dd>
              <dt>Contract</dt>
              <dd><AddrLink address={config.keyturnAddress} /></dd>
              {order.rated && (<><dt>Rating</dt><dd>given by the buyer</dd></>)}
            </dl>
            {events.length > 0 && (
              <>
                <hr className="rule" />
                <div className="stack" style={{ gap: 8 }}>
                  {events.map((e) => (
                    <div key={e.tx + e.name} className="spread small">
                      <span className="muted">{e.name}</span>
                      <TxLink hash={e.tx} />
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
