"use client";

import { useCallback, useEffect, useState } from "react";
import { isAddress, type Address } from "viem";
import { explainError } from "@keyturn/sdk";
import { useWallet } from "@/lib/wallet";
import { money, parseMoney } from "@/lib/format";
import { AddrLink, Notice, TxLink, useNow } from "@/components/ui";
import { NeedsWallet } from "@/components/Wallet";

type Mandate = Awaited<ReturnType<ReturnType<typeof useWallet>["read"]["allMandates"]>>[number];
const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

export default function Agents() {
  const w = useWallet();
  const now = useNow(5000);
  const [balance, setBalance] = useState<bigint>();
  const [mandates, setMandates] = useState<Mandate[]>();
  const [working, setWorking] = useState<string>();
  const [error, setError] = useState<string>();
  const [lastTx, setLastTx] = useState<{ label: string; hash: string }>();

  const [move, setMove] = useState("0.50");
  const [agent, setAgent] = useState("");
  const [perOrder, setPerOrder] = useState("0.30");
  const [daily, setDaily] = useState("0.50");
  const [days, setDays] = useState("7");
  const [sellers, setSellers] = useState("");

  const load = useCallback(() => {
    w.read.allMandates().then(setMandates).catch(() => setMandates([]));
    if (w.address) w.read.keyturnBalance(w.address).then(setBalance).catch(() => {});
  }, [w.read, w.address]);
  useEffect(load, [load]);

  async function run(label: string, fn: () => Promise<{ hash: string } | undefined>) {
    setError(undefined);
    setLastTx(undefined);
    setWorking(label);
    try {
      const tx = await fn();
      if (tx) setLastTx({ label, hash: tx.hash });
    } catch (e) {
      const msg = explainError(e);
      setError(/User rejected|denied/i.test(msg) ? "You cancelled the request in your wallet. Nothing changed." : msg);
    } finally {
      setWorking(undefined);
      w.refresh();
      load();
    }
  }

  const moveV = parseMoney(move);
  const perV = parseMoney(perOrder);
  const dailyV = parseMoney(daily);
  const daysV = /^\d+$/.test(days) && Number(days) >= 1 && Number(days) <= 365 ? Number(days) : undefined;
  const sellerList = sellers.split(/[\s,]+/).filter(Boolean);
  const errs = {
    agent: !agent ? undefined : !isAddress(agent) ? "That is not a wallet address. It starts with 0x and has 42 characters." : same(agent, w.address) ? "The agent must be a different wallet from yours." : undefined,
    perOrder: perV ? undefined : "Enter an amount above 0.",
    daily: !dailyV ? "Enter an amount above 0." : perV && dailyV < perV ? "The daily limit cannot be lower than the per-purchase limit." : undefined,
    days: daysV ? undefined : "Enter a number of days from 1 to 365.",
    sellers: sellerList.every((s) => isAddress(s)) ? undefined : "Each seller must be a wallet address, separated by commas.",
  };
  const canCreate = isAddress(agent) && !errs.agent && perV && dailyV && !errs.daily && daysV && !errs.sellers;

  const mine = mandates?.filter((m) => same(m.owner, w.address)) ?? [];
  const asAgent = mandates?.filter((m) => same(m.agent, w.address)) ?? [];

  const card = (m: Mandate, own: boolean) => {
    const expired = Number(m.expiry) * 1000 < now;
    const windowOver = (Number(m.windowStart) + 86400) * 1000 < now;
    const spent = windowOver ? 0n : m.spentInWindow;
    const pct = m.dailyCap > 0n ? Number((spent * 100n) / m.dailyCap) : 0;
    const live = !m.revoked && !expired;
    return (
      <div key={m.mandateId.toString()} className="card stack">
        <div className="spread">
          <strong>Limit #{m.mandateId.toString()}</strong>
          <span className={`tag ${live ? "good" : "bad"}`}>{m.revoked ? "cancelled" : expired ? "expired" : "active"}</span>
        </div>
        <dl className="facts">
          <dt>{own ? "Agent" : "Owner"}</dt>
          <dd><AddrLink address={own ? m.agent : m.owner} /></dd>
          <dt>Per purchase</dt>
          <dd className="num">up to {money(m.maxPerOrder)}</dd>
          <dt>Per day</dt>
          <dd className="num">up to {money(m.dailyCap)}</dd>
          <dt>{expired ? "Expired" : "Expires"}</dt>
          <dd>{new Date(Number(m.expiry) * 1000).toLocaleString()}</dd>
          <dt>Sellers</dt>
          <dd>{m.sellerRestricted ? "only the sellers you allowed" : "any seller"}</dd>
        </dl>
        <div className="stack" style={{ gap: 8 }}>
          <div className="spread small">
            <span className="muted">Spent in the current 24 hours</span>
            <span className="num">{money(spent)} of {money(m.dailyCap)}</span>
          </div>
          <div className="meter"><i style={{ width: `${Math.min(100, pct)}%` }} /></div>
        </div>
        {own && live && (
          <button type="button" className="btn danger" disabled={!!working} onClick={() => run(`Limit #${m.mandateId} cancelled`, () => w.client!.revokeMandate(m.mandateId))}>
            Cancel this agent now
          </button>
        )}
        {!own && live && (
          <pre className="code">
            <span className="c"># the agent buys with:</span>
            {"\n"}$ pnpm keyturn buy 1 --mandate {m.mandateId.toString()}
          </pre>
        )}
      </div>
    );
  };

  return (
    <div className="wrap page">
      <div className="page-head">
        <h1 className="page-title">Agent spending limits</h1>
        <p className="lede">
          Let an AI assistant buy for you inside limits the contract enforces. The agent&rsquo;s wallet holds only fee money. It spends from your balance here, can never
          withdraw it, and one transaction cancels it.
        </p>
      </div>

      <NeedsWallet reason="Connect your own wallet (the owner's, not the agent's) to set limits.">
        <div className="stack-l">
          {working && <Notice><span className="row" style={{ gap: 10 }}><span className="spinner" /> Waiting for the network: {working.toLowerCase()}…</span></Notice>}
          {error && <Notice kind="bad">{error}</Notice>}
          {lastTx && !working && <Notice kind="good">{lastTx.label}. <TxLink hash={lastTx.hash} /></Notice>}

          <div className="split" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1.25fr)" }}>
            <div className="card stack">
              <h2 className="h3">Your agent balance</h2>
              <div className="price num">
                {balance === undefined ? "…" : money(balance).split(" ")[0]}
                <small>tUSD8</small>
              </div>
              <p className="small muted">Agents spend from this balance. Refunds and seized seller deposits come back here.</p>
              <div className="field">
                <label htmlFor="move">Amount</label>
                <div className="input-unit">
                  <input id="move" className="input" inputMode="decimal" value={move} onChange={(e) => setMove(e.target.value)} />
                  <span>tUSD8</span>
                </div>
                {!moveV && <span className="err">Enter an amount above 0.</span>}
              </div>
              <div className="row">
                <button
                  type="button"
                  className="btn small"
                  disabled={!moveV || !!working || (w.balances ? moveV > w.balances.token : false)}
                  onClick={() => run(`Added ${money(moveV!)}`, async () => (await w.client!.approveIfNeeded(moveV!), w.client!.deposit(moveV!)))}
                >
                  Add to balance
                </button>
                <button
                  type="button"
                  className="btn ghost small"
                  disabled={!moveV || !!working || balance === undefined || moveV > balance}
                  onClick={() => run(`Withdrew ${money(moveV!)}`, () => w.client!.withdraw(moveV!))}
                >
                  Withdraw
                </button>
              </div>
              {moveV && w.balances && moveV > w.balances.token && <span className="small faint">Your wallet holds {money(w.balances.token)}.</span>}
            </div>

            <div className="card stack">
              <h2 className="h3">Set a limit for an agent</h2>
              <div className="field">
                <label htmlFor="agent">Agent&rsquo;s wallet address</label>
                <input id="agent" className="input mono" placeholder="0x…" value={agent} onChange={(e) => setAgent(e.target.value.trim())} />
                {errs.agent ? <span className="err">{errs.agent}</span> : <span className="hint">The address your assistant signs with. It needs a little tQDAY for fees, nothing else.</span>}
              </div>
              <div className="grid-3">
                <div className="field">
                  <label htmlFor="per">Per purchase</label>
                  <div className="input-unit">
                    <input id="per" className="input" inputMode="decimal" value={perOrder} onChange={(e) => setPerOrder(e.target.value)} />
                    <span>tUSD8</span>
                  </div>
                  {errs.perOrder && <span className="err">{errs.perOrder}</span>}
                </div>
                <div className="field">
                  <label htmlFor="daily">Per day</label>
                  <div className="input-unit">
                    <input id="daily" className="input" inputMode="decimal" value={daily} onChange={(e) => setDaily(e.target.value)} />
                    <span>tUSD8</span>
                  </div>
                  {errs.daily && <span className="err">{errs.daily}</span>}
                </div>
                <div className="field">
                  <label htmlFor="days">Valid for</label>
                  <div className="input-unit">
                    <input id="days" className="input" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
                    <span>days</span>
                  </div>
                  {errs.days && <span className="err">{errs.days}</span>}
                </div>
              </div>
              <div className="field">
                <label htmlFor="sellers">Only these sellers (optional)</label>
                <input id="sellers" className="input mono" placeholder="leave empty for any seller" value={sellers} onChange={(e) => setSellers(e.target.value)} />
                {errs.sellers && <span className="err">{errs.sellers}</span>}
              </div>
              <button
                type="button"
                className="btn"
                disabled={!canCreate || !!working}
                onClick={() =>
                  run("Limit created", () =>
                    w.client!.createMandate(agent as Address, perV!, dailyV!, BigInt(Math.floor(Date.now() / 1000) + daysV! * 86400), sellerList as Address[]),
                  )
                }
              >
                Create the limit
              </button>
            </div>
          </div>

          <div className="stack">
            <h2 className="h3">Limits you set</h2>
            {!mandates && <div className="skeleton" />}
            {mandates && mine.length === 0 && <Notice>No limits yet. An agent cannot spend anything until you create one.</Notice>}
            <div className="grid-2">{mine.map((m) => card(m, true))}</div>
          </div>

          {asAgent.length > 0 && (
            <div className="stack">
              <h2 className="h3">Limits this wallet acts under</h2>
              <div className="grid-2">{asAgent.map((m) => card(m, false))}</div>
            </div>
          )}
        </div>
      </NeedsWallet>
    </div>
  );
}
