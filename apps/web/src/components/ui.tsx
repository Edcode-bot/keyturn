"use client";

import { useEffect, useState, type ReactNode } from "react";
import { config } from "@keyturn/sdk";
import { short } from "@/lib/format";

export function TxLink({ hash, label }: { hash: string; label?: string }) {
  return (
    <a className="tx" href={config.txUrl(hash)} target="_blank" rel="noreferrer" title="Open this transaction on the Aevum explorer">
      {label ?? short(hash, 10, 6)} <span aria-hidden>↗</span>
    </a>
  );
}

export function AddrLink({ address }: { address: string }) {
  return (
    <a className="link mono" href={config.addressUrl(address)} target="_blank" rel="noreferrer">
      {short(address)}
    </a>
  );
}

export function Notice({ kind, children }: { kind?: "bad" | "good" | "warn"; children: ReactNode }) {
  return (
    <div className={`notice ${kind ?? ""}`} role={kind === "bad" ? "alert" : "status"}>
      {children}
    </div>
  );
}

export const Spinner = () => <span className="spinner" aria-hidden />;

/** A file drawn as its pieces. */
export function Pieces({ count, bad, free, locked, ok, large }: { count: number; bad?: number; free?: number[]; locked?: boolean; ok?: boolean; large?: boolean }) {
  const shown = Math.min(count, 48);
  return (
    <div className={`pieces ${large ? "lg" : ""}`} role="img" aria-label={`${count} pieces`}>
      {Array.from({ length: shown }, (_, i) => (
        <span key={i} className={`piece ${i === bad ? "bad" : free?.includes(i) ? "free" : ok ? "ok" : locked ? "locked" : ""}`} />
      ))}
      {count > shown && <span className="small faint">+{count - shown}</span>}
    </div>
  );
}

export type StepState = "done" | "active" | "todo" | "bad" | "good";
export interface StepItem {
  title: ReactNode;
  detail?: ReactNode;
  state: StepState;
  tx?: string;
}

export function Stepper({ steps }: { steps: StepItem[] }) {
  return (
    <ol className="steps">
      {steps.map((s, i) => (
        <li key={i} className={`step ${s.state}`}>
          <span className="bead" aria-hidden>
            {s.state === "done" || s.state === "good" ? "✓" : s.state === "bad" ? "!" : i + 1}
          </span>
          <div className="step-body">
            <div className="step-title">
              {s.title}
              {s.state === "active" && <Spinner />}
            </div>
            {s.detail && <div className="step-detail">{s.detail}</div>}
            {s.tx && <TxLink hash={s.tx} />}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Re-renders every second; returns the current time in ms. */
export function useNow(everyMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

export function Copy({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn ghost small"
      onClick={() => navigator.clipboard.writeText(text).then(() => (setDone(true), setTimeout(() => setDone(false), 1500)))}
    >
      {done ? "Copied" : label}
    </button>
  );
}
