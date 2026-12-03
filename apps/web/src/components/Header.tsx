"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { WalletButton } from "./Wallet";

const links = [
  { href: "/browse", label: "Browse" },
  { href: "/sell", label: "Sell" },
  { href: "/orders", label: "Orders" },
  { href: "/agents", label: "Agents" },
  { href: "/activity", label: "Activity" },
];

export function Header() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);

  return (
    <header className="header">
      <div className="wrap">
        <Link href="/" className="brand" aria-label="Keyturn home">
          <img src="/icon.svg" alt="" width={30} height={30} />
          Keyturn
        </Link>
        <nav id="site-nav" className={`nav ${open ? "open" : ""}`} aria-label="Main">
          {links.map((l) => (
            <Link key={l.href} href={l.href} aria-current={path.startsWith(l.href) || (l.href === "/browse" && path.startsWith("/listing")) ? "page" : undefined}>
              {l.label}
            </Link>
          ))}
        </nav>
        <WalletButton />
        <button type="button" className="btn ghost small menu-btn" aria-expanded={open} aria-controls="site-nav" onClick={() => setOpen((o) => !o)}>
          {open ? "Close" : "Menu"}
        </button>
      </div>
    </header>
  );
}
