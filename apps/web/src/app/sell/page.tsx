"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { decodeEventLog } from "viem";
import { explainError, fingerprint, keyturnAbi, sampleIndices, type Fingerprint } from "@keyturn/sdk";
import { useWallet } from "@/lib/wallet";
import { bytes, clean, money, parseMoney } from "@/lib/format";
import { Copy, Notice, Pieces, Stepper, type StepItem } from "@/components/ui";
import { NeedsWallet } from "@/components/Wallet";

const MAX_BYTES = 8 * 1024 * 1024;

interface Picked {
  name: string;
  mime: string;
  fp: Fingerprint;
  free: number[];
}

export default function Sell() {
  const w = useWallet();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [picked, setPicked] = useState<Picked>();
  const [fileError, setFileError] = useState<string>();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("0.10");
  const [bond, setBond] = useState("");
  const [slots, setSlots] = useState("2");
  const [url, setUrl] = useState("http://localhost:8787");
  const [phase, setPhase] = useState(-1); // -1 idle, 0 approve, 1 deposit, 2 list, 3 done
  const [txs, setTxs] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const [listingId, setListingId] = useState<string>();

  async function take(file?: File) {
    setFileError(undefined);
    if (!file) return;
    if (file.size === 0) return setFileError("That file is empty.");
    if (file.size > MAX_BYTES) return setFileError(`This page fingerprints files up to ${bytes(MAX_BYTES)} in the browser. Use the command-line tool for larger files.`);
    const data = new Uint8Array(await file.arrayBuffer());
    const fp = fingerprint(data);
    setPicked({ name: file.name, mime: file.type || "application/octet-stream", fp, free: sampleIndices(fp.contentRoot, fp.chunkCount) });
    if (!title) setTitle(file.name.replace(/\.[^.]+$/, ""));
    setListingId(undefined);
    setPhase(-1);
  }

  const priceV = parseMoney(price);
  const bondV = bond.trim() === "" ? priceV : parseMoney(bond);
  const slotsV = /^\d+$/.test(slots) && Number(slots) >= 1 && Number(slots) <= 50 ? BigInt(slots) : undefined;
  const urlOk = /^https?:\/\/[^\s]+$/i.test(url.trim());
  const errs = {
    price: priceV ? undefined : "Enter a price above 0, with at most 6 decimals.",
    bond: !bondV ? "Enter a deposit amount." : priceV && bondV < priceV ? "The deposit must be at least the price, so a cheated buyer is always made whole." : undefined,
    slots: slotsV ? undefined : "Enter a whole number from 1 to 50.",
    url: urlOk ? undefined : "Enter the web address of your seller service, starting with http:// or https://.",
  };
  const ready = picked && priceV && bondV && slotsV && urlOk && !errs.bond;
  const total = bondV && slotsV ? bondV * slotsV : 0n;
  const busy = phase >= 0 && phase < 3;

  async function list() {
    if (!w.client || !ready || !picked) return;
    setError(undefined);
    setTxs([]);
    try {
      setPhase(0);
      const ap = await w.client.approveIfNeeded(total);
      setTxs((t) => [...t, ap?.hash ?? ""]);
      setPhase(1);
      const dep = await w.client.depositBond(total);
      setTxs((t) => [...t, dep.hash]);
      setPhase(2);
      const created = await w.client.createListing(picked.fp.contentRoot, priceV!, bondV!, url.trim());
      setTxs((t) => [...t, created.hash]);
      for (const log of created.receipt.logs) {
        try {
          const ev = decodeEventLog({ abi: keyturnAbi, data: log.data, topics: log.topics });
          if (ev.eventName === "ListingCreated") setListingId(ev.args.listingId.toString());
        } catch {}
      }
      setPhase(3);
      w.refresh();
    } catch (e) {
      setPhase(-1);
      const msg = explainError(e);
      setError(/User rejected|denied/i.test(msg) ? "You cancelled the request in your wallet. Steps already confirmed stay as they are." : msg);
    }
  }

  const st = (i: number): StepItem["state"] => (phase > i ? "done" : phase === i ? "active" : "todo");
  const steps: StepItem[] = [
    { state: st(0), title: `Allow the contract to take ${money(total)}`, detail: "Skipped if already allowed.", tx: txs[0] || undefined },
    { state: st(1), title: `Put down ${money(total)} as your deposit`, detail: "Yours to withdraw whenever no order is using it.", tx: txs[1] },
    { state: st(2), title: "Publish the fingerprint and price", tx: txs[2] },
  ];

  const catalog = picked && listingId
    ? JSON.stringify([{ listingId: Number(listingId), title: clean(title, 80) || picked.name, description: clean(description, 400), filename: picked.name, mime: picked.mime, path: `./${picked.name}` }], null, 2)
    : "";

  return (
    <div className="wrap page">
      <div className="page-head">
        <h1 className="page-title">List a file</h1>
        <p className="lede">Your file never leaves your computer. This page fingerprints it here, then publishes only the fingerprint, the price and your deposit.</p>
      </div>

      <div className="split">
        <div className="stack-l">
          <div className="card stack">
            <h2 className="h3">1. Choose the file</h2>
            <div
              className={`drop ${over ? "over" : ""}`}
              role="button"
              tabIndex={0}
              onClick={() => input.current?.click()}
              onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
              onDragOver={(e) => (e.preventDefault(), setOver(true))}
              onDragLeave={() => setOver(false)}
              onDrop={(e) => (e.preventDefault(), setOver(false), take(e.dataTransfer.files[0]))}
            >
              <strong>{picked ? picked.name : "Drop a file here, or click to choose"}</strong>
              <span className="small muted">{picked ? `${bytes(picked.fp.fileLength)} in ${picked.fp.chunkCount} pieces` : `Any type, up to ${bytes(MAX_BYTES)}. Only sell files you own.`}</span>
              <input ref={input} type="file" hidden onChange={(e) => take(e.target.files?.[0])} />
            </div>
            {fileError && <Notice kind="bad">{fileError}</Notice>}
            {picked && (
              <>
                <Pieces count={picked.fp.chunkCount} locked free={picked.free} />
                <dl className="facts">
                  <dt>Fingerprint</dt>
                  <dd className="mono">{picked.fp.contentRoot}</dd>
                  <dt>Free sample</dt>
                  <dd>piece {picked.free.map((i) => i + 1).join(", ")} of {picked.fp.chunkCount}, fixed by the fingerprint</dd>
                </dl>
              </>
            )}
          </div>

          <div className="card stack">
            <h2 className="h3">2. Set the terms</h2>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="price">Price</label>
                <div className="input-unit">
                  <input id="price" className="input" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
                  <span>tUSD8</span>
                </div>
                {errs.price && <span className="err">{errs.price}</span>}
              </div>
              <div className="field">
                <label htmlFor="bond">Deposit at stake per order</label>
                <div className="input-unit">
                  <input id="bond" className="input" inputMode="decimal" placeholder={price} value={bond} onChange={(e) => setBond(e.target.value)} />
                  <span>tUSD8</span>
                </div>
                {errs.bond ? <span className="err">{errs.bond}</span> : <span className="hint">A buyer who proves a fake gets this on top of their refund.</span>}
              </div>
              <div className="field">
                <label htmlFor="slots">Orders open at the same time</label>
                <input id="slots" className="input" inputMode="numeric" value={slots} onChange={(e) => setSlots(e.target.value)} />
                {errs.slots ? <span className="err">{errs.slots}</span> : <span className="hint">You deposit {money(total)} now: one deposit per open order.</span>}
              </div>
              <div className="field">
                <label htmlFor="url">Your seller service address</label>
                <input id="url" className="input" value={url} onChange={(e) => setUrl(e.target.value)} />
                {errs.url ? <span className="err">{errs.url}</span> : <span className="hint">Where buyers fetch their locked copy. Saved on-chain with the listing.</span>}
              </div>
            </div>
            <div className="field">
              <label htmlFor="title">Title buyers see</label>
              <input id="title" className="input" maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="desc">Description</label>
              <textarea id="desc" className="input" style={{ minHeight: 88, padding: "10px 14px" }} maxLength={400} value={description} onChange={(e) => setDescription(e.target.value)} />
              <span className="hint">Title and description are served by your seller service, not stored on-chain.</span>
            </div>
          </div>
        </div>

        <aside className="card stack" style={{ position: "sticky", top: 88, gap: 20 }}>
          <h2 className="h3">3. Publish</h2>
          <Stepper steps={steps} />
          {error && <Notice kind="bad">{error}</Notice>}
          {phase < 3 && (
            <NeedsWallet reason="Connect the wallet that will receive payments.">
              {w.balances && total > w.balances.token && <Notice kind="warn">This wallet holds {money(w.balances.token)}; the deposit is {money(total)}.</Notice>}
              <button type="button" className="btn wide" disabled={!ready || busy} onClick={list}>
                {busy ? "Working…" : !picked ? "Choose a file first" : `Deposit ${money(total)} and list`}
              </button>
            </NeedsWallet>
          )}
          {phase === 3 && listingId && picked && (
            <div className="stack">
              <Notice kind="good">
                Listing #{listingId} is on-chain. <Link className="link" href={`/listing/${listingId}`}>Open it</Link>. It becomes buyable once your seller service is running.
              </Notice>
              <p className="small muted">Save this as <span className="mono">catalog.json</span> next to your file, then start the service:</p>
              <pre className="code">{catalog}</pre>
              <Copy text={catalog} label="Copy catalog.json" />
              <pre className="code">
                <span className="c"># in the Keyturn repo, with your seller wallet</span>
                {"\n"}$ CATALOG=./catalog.json pnpm seller
              </pre>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
