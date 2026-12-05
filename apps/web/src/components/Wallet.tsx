"use client";

import { useEffect, useRef, useState } from "react";
import { formatUnits } from "viem";
import { config } from "@keyturn/sdk";
import { useWallet } from "@/lib/wallet";
import { amount, short } from "@/lib/format";
import { Copy, Notice } from "./ui";

/** The two ways to connect, shown wherever a wallet is needed. */
export function ConnectChoices() {
  const w = useWallet();
  return (
    <div className="stack" style={{ gap: 10 }}>
      {w.wallets.length > 0 ? (
        // One button per installed wallet (EIP-6963), so the right extension opens even when several are installed.
        w.wallets.map((x) => (
          <button key={x.id} type="button" className="choice" onClick={() => w.connectBrowser(x.id)} disabled={w.connecting}>
            <b style={{ display: "flex", alignItems: "center", gap: 10 }}>
              {x.icon && <img src={x.icon} alt="" width={22} height={22} style={{ borderRadius: 5 }} />}
              Connect {x.name}
            </b>
            <span>The Aevum testnet is added to your wallet for you.</span>
          </button>
        ))
      ) : (
        <button type="button" className="choice" onClick={() => w.connectBrowser()} disabled={w.connecting}>
          <b>{w.hasBrowserWallet ? "Connect browser wallet" : "Browser wallet (not found)"}</b>
          <span>{w.hasBrowserWallet ? "MetaMask or any wallet in this browser. The Aevum testnet is added for you." : "Install MetaMask, or open this page inside your wallet app's browser."}</span>
        </button>
      )}
      {w.connecting && w.hint && <Notice kind="warn">{w.hint}</Notice>}
      <button type="button" className="choice" onClick={w.connectDemo}>
        <b>Use a demo wallet</b>
        <span>A throwaway testnet wallet made in this browser. No install. Fund it from the faucet.</span>
      </button>
      {w.error && <Notice kind="bad">{w.error}</Notice>}
    </div>
  );
}

export function WalletButton() {
  const w = useWallet();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  useEffect(() => {
    if (w.address) setOpen(false);
  }, [w.address]);

  const lowGas = w.balances && w.balances.native === 0n;

  return (
    <div className="wallet" ref={box}>
      <button type="button" className="wallet-pill" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)}>
        {w.address ? (
          <>
            <span className={`dot ${w.wrongNetwork ? "bad" : lowGas ? "warn" : ""}`} />
            <span className="mono">{short(w.address, 6, 4)}</span>
            {w.balances && !w.wrongNetwork && <span className="hide-s num muted">{amount(w.balances.token)} {config.stablecoin.symbol}</span>}
          </>
        ) : (
          "Connect wallet"
        )}
      </button>

      {open && (
        <div className="pop" role="dialog" aria-label="Wallet">
          {!w.address ? (
            <ConnectChoices />
          ) : (
            <>
              <div className="stack" style={{ gap: 6 }}>
                <span className="small faint">{w.kind === "demo" ? "Demo wallet (testnet only, kept in this browser)" : "Browser wallet"}</span>
                <span className="mono break">{w.address}</span>
                <div className="row">
                  <Copy text={w.address} label="Copy address" />
                  <a className="btn ghost small" href={config.addressUrl(w.address)} target="_blank" rel="noreferrer">
                    Explorer ↗
                  </a>
                </div>
              </div>
              {w.wrongNetwork ? (
                <Notice kind="warn">
                  Your wallet is on another network.
                  <div style={{ marginTop: 10 }}>
                    <button type="button" className="btn small" onClick={w.switchNetwork}>
                      Switch to Aevum testnet
                    </button>
                  </div>
                </Notice>
              ) : (
                <dl className="facts">
                  <dt>{config.stablecoin.symbol}</dt>
                  <dd className="num">{w.balances ? amount(w.balances.token) : "…"}</dd>
                  <dt>tQDAY (fees)</dt>
                  <dd className="num">{w.balances ? Number(formatUnits(w.balances.native, 18)).toFixed(4) : "…"}</dd>
                </dl>
              )}
              {w.balances && (w.balances.native === 0n || w.balances.token === 0n) && !w.wrongNetwork && (
                <Notice kind="warn">
                  This wallet needs test funds: tQDAY for network fees and {config.stablecoin.symbol} to pay.{" "}
                  <a className="link" href={config.links.faucet} target="_blank" rel="noreferrer">
                    Open the faucet ↗
                  </a>
                </Notice>
              )}
              <button type="button" className="btn ghost small" onClick={w.disconnect}>
                Disconnect
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Wraps an action area: shows connect choices or a network prompt until a wallet is ready. */
export function NeedsWallet({ children, reason }: { children: React.ReactNode; reason: string }) {
  const w = useWallet();
  if (w.client) return <>{children}</>;
  if (w.address && w.wrongNetwork)
    return (
      <Notice kind="warn">
        Your wallet is on another network.
        <div style={{ marginTop: 10 }}>
          <button type="button" className="btn small" onClick={w.switchNetwork}>
            Switch to Aevum testnet
          </button>
        </div>
      </Notice>
    );
  return (
    <div className="stack">
      <p className="muted small">{reason}</p>
      <ConnectChoices />
    </div>
  );
}
